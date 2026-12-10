'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createRunner, cleanError, CommandError } = require('../src/runner');

test('cleanError strips ANSI codes and progress lines', () => {
  const raw = '\x1b[2K[1/6] Fetching image [0s]\n\x1b[31mError: not found\x1b[0m\n';
  assert.equal(cleanError(raw), 'Error: not found');
});

test('cleanError adds a hint for busy host ports', () => {
  const out = cleanError('Error: bind(...): Address already in use (errno: 48)');
  assert.match(out, /already in use by another program/);
  assert.match(out, /errno: 48/);
});

// A stand-in `container` binary lets us exercise the real execFile path.
function fakeBin(script) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cd-bin-'));
  const bin = path.join(dir, 'container');
  fs.writeFileSync(bin, `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  return bin;
}

test('runner.json parses stdout and passes args through', async () => {
  const runner = createRunner(fakeBin('printf \'{"args":"%s"}\' "$*"'));
  assert.deepEqual(await runner.json(['list', '--all']), { args: 'list --all' });
});

test('runner.run rejects with cleaned stderr on failure', async () => {
  const runner = createRunner(fakeBin('echo "[1/2] x" >&2; echo "Error: boom" >&2; exit 1'));
  await assert.rejects(runner.run(['stop', 'x']), (err) => {
    assert.ok(err instanceof CommandError);
    assert.equal(err.message, 'Error: boom');
    assert.equal(err.status, 502);
    return true;
  });
});

test('runner.json rejects on invalid JSON', async () => {
  const runner = createRunner(fakeBin('echo not-json'));
  await assert.rejects(runner.json(['list']), /Could not parse JSON/);
});

test('runner.stream spawns a long-running process', async () => {
  const runner = createRunner(fakeBin('echo hello; echo world'));
  const child = runner.stream(['logs', 'x']);
  let out = '';
  child.stdout.on('data', (c) => { out += c; });
  await new Promise((r) => child.on('close', r));
  assert.equal(out, 'hello\nworld\n');
});
