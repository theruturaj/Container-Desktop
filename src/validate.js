'use strict';

// Every value that reaches the `container` CLI passes through one of these.
// Arguments are passed as an argv array (never a shell string), so the main
// risks are flag injection (values starting with "-") and junk input.

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
const IMAGE_RE = /^[A-Za-z0-9][A-Za-z0-9._\/:@-]{0,255}$/;
const PORT_RE = /^(?:(?:\d{1,3}\.){3}\d{1,3}:)?\d{1,5}:\d{1,5}(?:\/(?:tcp|udp))?$/;
const ENV_RE = /^[A-Za-z_][A-Za-z0-9_]*=[^\0\n]*$/;
const MEMORY_RE = /^\d{1,6}[KMGT]?$/i;
const MOUNT_RE = /^[^\0\n,]+:[^\0\n,]+(?::ro)?$/;
const MAX_ARGS = 64;

class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ValidationError';
    this.status = 400;
  }
}

function check(re, value, label) {
  if (typeof value !== 'string' || !re.test(value)) {
    throw new ValidationError(`Invalid ${label}: ${JSON.stringify(value)}`);
  }
  return value;
}

const assertId = (v) => check(ID_RE, v, 'id');
const assertImage = (v) => check(IMAGE_RE, v, 'image reference');

function optionalList(value, re, label) {
  if (value === undefined || value === null || value === '') return [];
  if (!Array.isArray(value)) throw new ValidationError(`${label} must be a list`);
  if (value.length > MAX_ARGS) throw new ValidationError(`Too many ${label}`);
  return value.filter((v) => v !== '').map((v) => check(re, String(v).trim(), label));
}

function parseCommand(cmd) {
  if (cmd === undefined || cmd === null || cmd === '') return [];
  const parts = Array.isArray(cmd) ? cmd.map(String) : splitArgs(String(cmd));
  if (parts.length > MAX_ARGS) throw new ValidationError('Command has too many arguments');
  for (const p of parts) {
    if (p.includes('\0')) throw new ValidationError('Command contains a null byte');
  }
  return parts;
}

// Minimal shell-like splitter: whitespace separates, single/double quotes group.
function splitArgs(input) {
  const out = [];
  let cur = '';
  let quote = null;
  let has = false;
  for (const ch of input) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      has = true;
    } else if (/\s/.test(ch)) {
      if (has || cur) out.push(cur);
      cur = '';
      has = false;
    } else {
      cur += ch;
      has = true;
    }
  }
  if (quote) throw new ValidationError('Unterminated quote in command');
  if (has || cur) out.push(cur);
  return out;
}

/** Turn a run request body into a `container run` argv. Returns a new array. */
function buildRunArgs(body) {
  if (!body || typeof body !== 'object') throw new ValidationError('Missing request body');
  const args = ['run', '--detach'];
  if (body.name) args.push('--name', assertId(body.name));
  if (body.rm) args.push('--rm');
  if (body.cpus !== undefined && body.cpus !== '') {
    const cpus = Number(body.cpus);
    if (!Number.isInteger(cpus) || cpus < 1 || cpus > 64) throw new ValidationError('cpus must be 1-64');
    args.push('--cpus', String(cpus));
  }
  if (body.memory) args.push('--memory', check(MEMORY_RE, body.memory, 'memory'));
  for (const p of optionalList(body.ports, PORT_RE, 'port')) args.push('--publish', p);
  for (const e of optionalList(body.env, ENV_RE, 'env var')) args.push('--env', e);
  for (const v of optionalList(body.volumes, MOUNT_RE, 'volume')) args.push('--volume', v);
  args.push(assertImage(body.image));
  return [...args, ...parseCommand(body.command)];
}

function parseTail(value) {
  if (value === undefined || value === null || value === '') return 200;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > 100000) throw new ValidationError('tail must be 0-100000');
  return n;
}

module.exports = {
  ValidationError,
  assertId,
  assertImage,
  buildRunArgs,
  parseTail,
  splitArgs,
};
