'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { createApi } = require('../src/api');
const { createServer } = require('../src/server');
const fx = require('./fixtures');

const TOKEN = 'a'.repeat(48);

/** Fake runner that records argv and replies from a table. */
function fakeRunner(replies = {}) {
  const calls = [];
  const lookup = (args) => {
    const key = args.join(' ');
    const hit = Object.keys(replies).find((k) => key.startsWith(k));
    if (hit === undefined) return undefined;
    const value = replies[hit];
    if (value instanceof Error) throw value;
    return value;
  };
  const streams = [];
  return {
    calls,
    streams,
    async run(args) { calls.push(args); return { stdout: lookup(args) ?? '', stderr: '' }; },
    async json(args) { calls.push(args); return lookup(args) ?? []; },
    stream(args) {
      calls.push(args);
      const child = new EventEmitter();
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      child.exitCode = null;
      child.kill = () => { child.killed = true; };
      streams.push(child);
      return child;
    },
  };
}

async function withServer(runner, fn) {
  const { server } = createServer({ api: createApi(runner), port: 0, token: TOKEN, log: { error() {} } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  // Host allow-list is bound to the configured port; rebuild with the real one.
  server.close();
  const real = createServer({ api: createApi(runner), port, token: TOKEN, log: { error() {} } });
  await new Promise((r) => real.server.listen(port, '127.0.0.1', r));
  const base = `http://127.0.0.1:${port}`;
  const req = (path, opts = {}) =>
    fetch(base + path, { ...opts, headers: { 'x-cd-token': TOKEN, ...(opts.headers || {}) } });
  try {
    await fn({ req, base, port });
  } finally {
    real.server.closeAllConnections();
    await new Promise((r) => real.server.close(r));
  }
}

test('rejects API calls without the token', async () => {
  await withServer(fakeRunner(), async ({ base }) => {
    const res = await fetch(`${base}/api/containers`);
    assert.equal(res.status, 403);
    const body = await res.json();
    assert.equal(body.success, false);
  });
});

test('rejects foreign Host headers (DNS rebinding)', async () => {
  const http = require('node:http');
  await withServer(fakeRunner(), async ({ port }) => {
    const status = await new Promise((resolve) => {
      http.get({ host: '127.0.0.1', port, path: '/', headers: { Host: 'evil.example:80' } },
        (res) => { res.resume(); resolve(res.statusCode); });
    });
    assert.equal(status, 421);
  });
});

test('serves index.html with the token injected', async () => {
  await withServer(fakeRunner(), async ({ base }) => {
    const html = await (await fetch(`${base}/`)).text();
    assert.ok(html.includes(TOKEN));
    assert.ok(!html.includes('__CD_TOKEN__'));
  });
});

test('blocks path traversal on static files', async () => {
  await withServer(fakeRunner(), async ({ base }) => {
    const res = await fetch(`${base}/..%2Fpackage.json`);
    assert.equal(res.status, 404);
  });
});

test('GET /api/containers returns normalized list', async () => {
  const runner = fakeRunner({ 'list --all --format json': fx.containers });
  await withServer(runner, async ({ req }) => {
    const body = await (await req('/api/containers')).json();
    assert.equal(body.success, true);
    assert.equal(body.data[0].id, 'uitest');
    assert.deepEqual(runner.calls[0], ['list', '--all', '--format', 'json']);
  });
});

test('container actions map to CLI commands', async () => {
  const runner = fakeRunner();
  await withServer(runner, async ({ req }) => {
    for (const action of ['start', 'stop', 'kill']) {
      const res = await req(`/api/containers/web/${action}`, { method: 'POST' });
      assert.equal(res.status, 200);
    }
    await req('/api/containers/web?force=1', { method: 'DELETE' });
    assert.deepEqual(runner.calls, [
      ['start', 'web'], ['stop', 'web'], ['kill', 'web'], ['delete', '--force', 'web'],
    ]);
  });
});

test('unknown action and bad id return 400 without calling the CLI', async () => {
  const runner = fakeRunner();
  await withServer(runner, async ({ req }) => {
    assert.equal((await req('/api/containers/web/explode', { method: 'POST' })).status, 400);
    assert.equal((await req('/api/containers/-rf/stop', { method: 'POST' })).status, 400);
    assert.equal(runner.calls.length, 0);
  });
});

test('wrong method returns 405, unknown path 404', async () => {
  await withServer(fakeRunner(), async ({ req }) => {
    assert.equal((await req('/api/containers/web/start')).status, 405);
    assert.equal((await req('/api/nope')).status, 404);
  });
});

test('POST /api/containers runs with validated args', async () => {
  const runner = fakeRunner({ run: 'web\n' });
  await withServer(runner, async ({ req }) => {
    const res = await req('/api/containers', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ image: 'nginx', name: 'web', ports: ['8080:80'] }),
    });
    const body = await res.json();
    assert.equal(body.data.id, 'web');
    assert.deepEqual(runner.calls[0], ['run', '--detach', '--name', 'web', '--publish', '8080:80', 'nginx']);
  });
});

test('POST rejects non-JSON and invalid JSON bodies', async () => {
  await withServer(fakeRunner(), async ({ req }) => {
    const r1 = await req('/api/images/pull', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'x' });
    assert.equal(r1.status, 415);
    const r2 = await req('/api/images/pull', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{' });
    assert.equal(r2.status, 400);
  });
});

test('CLI failures surface as 502 with the message', async () => {
  const err = Object.assign(new Error('container not found: ghost'), { status: 502 });
  await withServer(fakeRunner({ 'stop ghost': err }), async ({ req }) => {
    const res = await req('/api/containers/ghost/stop', { method: 'POST' });
    assert.equal(res.status, 502);
    assert.match((await res.json()).error, /not found/);
  });
});

test('image delete uses the ref query param', async () => {
  const runner = fakeRunner();
  await withServer(runner, async ({ req }) => {
    await req('/api/images?ref=' + encodeURIComponent('ghcr.io/a/b:1'), { method: 'DELETE' });
    assert.deepEqual(runner.calls[0], ['image', 'delete', 'ghcr.io/a/b:1']);
  });
});

test('volumes and networks create/delete', async () => {
  const runner = fakeRunner();
  const json = { 'content-type': 'application/json' };
  await withServer(runner, async ({ req }) => {
    await req('/api/volumes', { method: 'POST', headers: json, body: JSON.stringify({ name: 'data' }) });
    await req('/api/volumes/data', { method: 'DELETE' });
    await req('/api/networks', { method: 'POST', headers: json, body: JSON.stringify({ name: 'lan' }) });
    await req('/api/networks/lan', { method: 'DELETE' });
    assert.deepEqual(runner.calls, [
      ['volume', 'create', 'data'], ['volume', 'delete', 'data'],
      ['network', 'create', 'lan'], ['network', 'delete', 'lan'],
    ]);
  });
});

test('GET /api/system combines status and disk usage', async () => {
  const runner = fakeRunner({ 'system status': { status: 'running' }, 'system df': { images: {} } });
  await withServer(runner, async ({ req }) => {
    const { data } = await (await req('/api/system')).json();
    assert.deepEqual(data, { status: { status: 'running' }, disk: { images: {} } });
  });
});

test('logs stream as server-sent events and kill the process on disconnect', async () => {
  const runner = fakeRunner();
  await withServer(runner, async ({ base }) => {
    const ac = new AbortController();
    const res = await fetch(`${base}/api/containers/web/logs?tail=10&token=${TOKEN}`, { signal: ac.signal });
    assert.equal(res.headers.get('content-type'), 'text/event-stream');
    assert.deepEqual(runner.calls[0], ['logs', '--follow', '-n', '10', 'web']);

    const child = runner.streams[0];
    child.stdout.write('line one\nline two\npart');
    const reader = res.body.getReader();
    let text = '';
    while (!text.includes('event: lines')) {
      const { value } = await reader.read();
      text += Buffer.from(value).toString('utf8');
    }
    assert.match(text, /event: lines\ndata: \["line one","line two"\]/);
    assert.ok(!text.includes('part'), 'partial line is held back until newline');

    ac.abort();
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(child.killed, true);
  });
});

test('logs: boot log, no follow, all lines', async () => {
  const runner = fakeRunner();
  await withServer(runner, async ({ base }) => {
    const p = fetch(`${base}/api/containers/web/logs?boot=1&follow=0&tail=0&token=${TOKEN}`);
    await new Promise((r) => setTimeout(r, 50));
    const child = runner.streams[0];
    child.stdout.end('done');
    child.exitCode = 0;
    child.emit('close', 0);
    const text = await (await p).text();
    assert.deepEqual(runner.calls[0], ['logs', '--boot', 'web']);
    assert.match(text, /data: \["done"\]/);
    assert.match(text, /event: end/);
  });
});
