// Thin client for the local server. Every call carries the per-launch token.

const TOKEN = document.querySelector('meta[name="cd-token"]').content;

async function request(method, path, body) {
  const opts = { method, headers: { 'x-cd-token': TOKEN } };
  if (body !== undefined) {
    opts.headers['content-type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(path, opts);
  } catch {
    throw new Error('Cannot reach Container Desk server. Is it still running?');
  }
  if (res.status === 403) {
    // The server was restarted and issued a new token; reload to pick it up.
    location.reload();
    throw new Error('Server restarted, reloading…');
  }
  const payload = await res.json().catch(() => null);
  if (!res.ok || !payload || !payload.success) {
    throw new Error((payload && payload.error) || `Request failed (${res.status})`);
  }
  return payload.data;
}

const enc = encodeURIComponent;

export const api = {
  system: () => request('GET', '/api/system'),
  containers: () => request('GET', '/api/containers'),
  stats: () => request('GET', '/api/stats'),
  inspect: (id) => request('GET', `/api/containers/${enc(id)}`),
  run: (spec) => request('POST', '/api/containers', spec),
  action: (id, action) => request('POST', `/api/containers/${enc(id)}/${action}`),
  remove: (id, force) => request('DELETE', `/api/containers/${enc(id)}${force ? '?force=1' : ''}`),
  images: () => request('GET', '/api/images'),
  pull: (reference) => request('POST', '/api/images/pull', { reference }),
  pruneImages: () => request('POST', '/api/images/prune'),
  removeImage: (ref) => request('DELETE', `/api/images?ref=${enc(ref)}`),
  volumes: () => request('GET', '/api/volumes'),
  createVolume: (name) => request('POST', '/api/volumes', { name }),
  removeVolume: (name) => request('DELETE', `/api/volumes/${enc(name)}`),
  networks: () => request('GET', '/api/networks'),
  createNetwork: (name) => request('POST', '/api/networks', { name }),
  removeNetwork: (name) => request('DELETE', `/api/networks/${enc(name)}`),
  logsUrl: (id, { tail, follow, boot }) =>
    `/api/containers/${enc(id)}/logs?tail=${tail}&follow=${follow ? 1 : 0}&boot=${boot ? 1 : 0}&token=${TOKEN}`,
};
