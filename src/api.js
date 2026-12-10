'use strict';

const normalize = require('./normalize');
const { ValidationError, assertId, assertImage, buildRunArgs, parseTail } = require('./validate');

const PULL_TIMEOUT_MS = 15 * 60_000;
const ACTIONS = { start: ['start'], stop: ['stop'], kill: ['kill'] };

/**
 * Build the route table. `runner` is injected so tests can use a fake.
 * Each handler gets { params, query, body } and returns JSON-able data,
 * except streaming handlers, which get the raw req/res.
 */
function createApi(runner) {
  const routes = [
    get('/api/system', async () => {
      const [status, disk] = await Promise.all([
        runner.json(['system', 'status', '--format', 'json']),
        runner.json(['system', 'df', '--format', 'json']).catch(() => null),
      ]);
      return { status, disk };
    }),

    get('/api/containers', async () =>
      normalize.containers(await runner.json(['list', '--all', '--format', 'json']))),

    get('/api/stats', async () =>
      normalize.stats(await runner.json(['stats', '--no-stream', '--format', 'json']))),

    get('/api/containers/:id', async ({ params }) => {
      const out = await runner.json(['inspect', assertId(params.id)]);
      return Array.isArray(out) ? out[0] ?? null : out;
    }),

    post('/api/containers', async ({ body }) => {
      const { stdout } = await runner.run(buildRunArgs(body), { timeoutMs: PULL_TIMEOUT_MS });
      const lines = stdout.trim().split('\n');
      return { id: lines[lines.length - 1] || null };
    }),

    post('/api/containers/:id/:action', async ({ params }) => {
      const action = ACTIONS[params.action];
      if (!action) throw new ValidationError(`Unknown action: ${params.action}`);
      await runner.run([...action, assertId(params.id)]);
      return { id: params.id, action: params.action };
    }),

    del('/api/containers/:id', async ({ params, query }) => {
      const force = query.get('force') === '1' ? ['--force'] : [];
      await runner.run(['delete', ...force, assertId(params.id)]);
      return { id: params.id, deleted: true };
    }),

    stream('/api/containers/:id/logs', (ctx) => streamLogs(runner, ctx)),

    get('/api/images', async () =>
      normalize.images(await runner.json(['image', 'list', '--format', 'json']))),

    post('/api/images/pull', async ({ body }) => {
      const ref = assertImage(body && body.reference);
      await runner.run(['image', 'pull', '--progress', 'none', ref], { timeoutMs: PULL_TIMEOUT_MS });
      return { reference: ref, pulled: true };
    }),

    post('/api/images/prune', async () => {
      const { stdout } = await runner.run(['image', 'prune']);
      return { output: stdout.trim() };
    }),

    del('/api/images', async ({ query }) => {
      const ref = assertImage(query.get('ref'));
      await runner.run(['image', 'delete', ref]);
      return { reference: ref, deleted: true };
    }),

    get('/api/volumes', async () =>
      normalize.volumes(await runner.json(['volume', 'list', '--format', 'json']))),

    post('/api/volumes', async ({ body }) => {
      const name = assertId(body && body.name);
      await runner.run(['volume', 'create', name]);
      return { name, created: true };
    }),

    del('/api/volumes/:name', async ({ params }) => {
      await runner.run(['volume', 'delete', assertId(params.name)]);
      return { name: params.name, deleted: true };
    }),

    get('/api/networks', async () =>
      normalize.networks(await runner.json(['network', 'list', '--format', 'json']))),

    post('/api/networks', async ({ body }) => {
      const name = assertId(body && body.name);
      await runner.run(['network', 'create', name]);
      return { name, created: true };
    }),

    del('/api/networks/:name', async ({ params }) => {
      await runner.run(['network', 'delete', assertId(params.name)]);
      return { name: params.name, deleted: true };
    }),
  ];

  return { match: (method, pathname) => matchRoute(routes, method, pathname) };
}

function streamLogs(runner, { params, query, req, res }) {
  const id = assertId(params.id);
  const tail = parseTail(query.get('tail'));
  const args = ['logs'];
  if (query.get('boot') === '1') args.push('--boot');
  if (query.get('follow') !== '0') args.push('--follow');
  if (tail > 0) args.push('-n', String(tail));
  args.push(id);

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
  });
  const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  res.write(': connected\n\n'); // flush headers so the client sees the stream open now

  const child = runner.stream(args);
  let partial = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    const lines = (partial + chunk).split('\n');
    partial = lines.pop();
    if (lines.length) send('lines', lines);
  });
  let errText = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => { errText += chunk; });
  child.on('error', (err) => send('error', { message: err.message }));
  child.on('close', (code) => {
    if (partial) send('lines', [partial]);
    if (code && errText) send('error', { message: errText.trim() });
    send('end', { code });
    res.end();
  });
  const heartbeat = setInterval(() => res.write(': ping\n\n'), 15_000);
  const stop = () => {
    clearInterval(heartbeat);
    if (child.exitCode === null) child.kill('SIGTERM');
  };
  req.on('close', stop);
  res.on('close', stop);
}

function compile(method, pattern, handler, kind = 'json') {
  const keys = [];
  const re = new RegExp(
    '^' + pattern.replace(/:([a-z]+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$',
  );
  return { method, re, keys, handler, kind };
}
const get = (p, h) => compile('GET', p, h);
const post = (p, h) => compile('POST', p, h);
const del = (p, h) => compile('DELETE', p, h);
const stream = (p, h) => compile('GET', p, h, 'stream');

function matchRoute(routes, method, pathname) {
  let pathMatched = false;
  for (const r of routes) {
    const m = r.re.exec(pathname);
    if (!m) continue;
    pathMatched = true;
    if (r.method !== method) continue;
    const params = {};
    r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
    return { route: r, params };
  }
  return pathMatched ? { methodNotAllowed: true } : null;
}

module.exports = { createApi };
