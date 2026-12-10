'use strict';

// Map the CLI's verbose JSON into the small shapes the UI needs.
// Each function returns new objects and tolerates missing fields.

const first = (arr) => (Array.isArray(arr) && arr.length ? arr[0] : undefined);

function container(raw) {
  const cfg = raw.configuration || {};
  const status = raw.status || {};
  const net = first(status.networks) || {};
  const proc = cfg.initProcess || {};
  const res = cfg.resources || {};
  return {
    id: raw.id || cfg.id,
    image: (cfg.image && cfg.image.reference) || '',
    state: status.state || 'unknown',
    created: cfg.creationDate || null,
    started: status.startedDate || null,
    ip: net.ipv4Address ? net.ipv4Address.split('/')[0] : '',
    command: [proc.executable, ...(proc.arguments || [])].filter(Boolean).join(' '),
    ports: (cfg.publishedPorts || []).map(portLabel),
    cpus: res.cpus || null,
    memoryBytes: res.memoryInBytes || null,
  };
}

function portLabel(p) {
  const host = p.hostAddress && p.hostAddress !== '0.0.0.0' ? `${p.hostAddress}:` : '';
  const hostPort = p.hostPort ?? p.port ?? '?';
  const ctrPort = p.containerPort ?? p.port ?? '?';
  return `${host}${hostPort}→${ctrPort}/${p.proto || p.protocol || 'tcp'}`;
}

function image(raw) {
  const cfg = raw.configuration || {};
  const variants = raw.variants || [];
  const [repo, tag] = splitRef(cfg.name || '');
  return {
    id: raw.id || '',
    reference: cfg.name || '',
    repository: repo,
    tag,
    created: cfg.creationDate || null,
    sizeBytes: variants.reduce((sum, v) => sum + (v.size || 0), 0),
    platforms: variants
      .map((v) => v.platform)
      .filter(Boolean)
      .map((p) => [p.os, p.architecture, p.variant].filter(Boolean).join('/')),
  };
}

function splitRef(ref) {
  const at = ref.indexOf('@');
  if (at !== -1) return [ref.slice(0, at), ref.slice(at + 1, at + 20)];
  const colon = ref.lastIndexOf(':');
  if (colon > ref.lastIndexOf('/')) return [ref.slice(0, colon), ref.slice(colon + 1)];
  return [ref, 'latest'];
}

function volume(raw) {
  const cfg = raw.configuration || raw;
  return {
    name: raw.name || cfg.name || raw.id || '',
    driver: cfg.driver || raw.driver || 'local',
    format: cfg.format || '',
    // Max capacity of the sparse disk image, not bytes used.
    capacityBytes: raw.sizeInBytes ?? cfg.sizeInBytes ?? null,
    created: cfg.creationDate || raw.createdAt || null,
    source: cfg.source || raw.source || '',
  };
}

function network(raw) {
  const cfg = raw.configuration || {};
  const status = raw.status || {};
  const labels = cfg.labels || {};
  return {
    name: cfg.name || raw.id || '',
    mode: cfg.mode || '',
    subnet: status.ipv4Subnet || '',
    gateway: status.ipv4Gateway || '',
    builtin: labels['com.apple.container.resource.role'] === 'builtin',
  };
}

function stats(raw) {
  return {
    id: raw.id,
    cpuPercent: typeof raw.cpuUtilization === 'number' ? raw.cpuUtilization * 100 : null,
    memoryUsageBytes: raw.memoryUsageBytes ?? null,
    memoryLimitBytes: raw.memoryLimitBytes ?? null,
    networkRxBytes: raw.networkRxBytes ?? null,
    networkTxBytes: raw.networkTxBytes ?? null,
    processes: raw.numProcesses ?? null,
  };
}

const list = (fn) => (raw) => (Array.isArray(raw) ? raw.map(fn) : []);

module.exports = {
  containers: list(container),
  images: list(image),
  volumes: list(volume),
  networks: list(network),
  stats: list(stats),
  splitRef,
};
