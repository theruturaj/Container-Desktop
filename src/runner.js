'use strict';

const { execFile, spawn } = require('node:child_process');

const DEFAULT_BIN = process.env.CONTAINER_BIN || '/usr/local/bin/container';
const DEFAULT_TIMEOUT_MS = 60_000;
const MAX_BUFFER = 32 * 1024 * 1024;

class CommandError extends Error {
  constructor(message, { code, stderr } = {}) {
    super(message);
    this.name = 'CommandError';
    this.status = 502;
    this.code = code;
    this.stderr = stderr;
  }
}

// Known low-level failures, rewritten into something actionable.
const HINTS = [
  [/Address already in use/i, 'A host port you published is already in use by another program. Pick a different host port.'],
  [/Plugins are unavailable|XPC connection error|Connection invalid/i, 'The container service is not running. Run: container system start'],
];

// Strip ANSI escapes and spinner noise so CLI errors read cleanly in the UI.
function cleanError(text) {
  const cleaned = stripNoise(text);
  const hint = HINTS.find(([re]) => re.test(cleaned));
  return hint ? `${hint[1]}\n\n${cleaned}` : cleaned;
}

function stripNoise(text) {
  return String(text || '')
    .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .filter((l) => !/^\[\d+\/\d+\]/.test(l))
    .join('\n');
}

/** Real runner: shells out to the `container` CLI with an argv array (no shell). */
function createRunner(bin = DEFAULT_BIN) {
  function run(args, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
    return new Promise((resolve, reject) => {
      execFile(bin, args, { timeout: timeoutMs, maxBuffer: MAX_BUFFER }, (err, stdout, stderr) => {
        if (err) {
          const detail = cleanError(stderr) || err.message;
          reject(new CommandError(detail, { code: err.code, stderr }));
          return;
        }
        resolve({ stdout, stderr });
      });
    });
  }

  async function json(args, opts) {
    const { stdout } = await run(args, opts);
    try {
      return JSON.parse(stdout || 'null');
    } catch {
      throw new CommandError(`Could not parse JSON from: container ${args.join(' ')}`);
    }
  }

  /** Long-running process (logs -f). Caller must kill it. */
  function stream(args) {
    return spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  }

  return { run, json, stream };
}

module.exports = { createRunner, CommandError, cleanError };
