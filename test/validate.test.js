'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { assertId, assertImage, buildRunArgs, parseTail, splitArgs, ValidationError } = require('../src/validate');

test('assertId accepts normal ids and rejects flag injection', () => {
  assert.equal(assertId('web-1'), 'web-1');
  assert.equal(assertId('a.b_c'), 'a.b_c');
  for (const bad of ['-rf', '--all', '', 'a b', 'a/b', '../x', undefined, 5]) {
    assert.throws(() => assertId(bad), ValidationError, String(bad));
  }
});

test('assertImage accepts registry references', () => {
  for (const ok of ['alpine', 'nginx:1.27', 'ghcr.io/org/app:v1', 'alpine@sha256:abc123']) {
    assert.equal(assertImage(ok), ok);
  }
  assert.throws(() => assertImage('--platform=x'), ValidationError);
  assert.throws(() => assertImage('a b'), ValidationError);
});

test('splitArgs handles quotes and whitespace', () => {
  assert.deepEqual(splitArgs(`sh -c "echo hi; sleep 1"`), ['sh', '-c', 'echo hi; sleep 1']);
  assert.deepEqual(splitArgs(`echo '' x`), ['echo', '', 'x']);
  assert.deepEqual(splitArgs('  a   b  '), ['a', 'b']);
  assert.throws(() => splitArgs('echo "oops'), ValidationError);
});

test('buildRunArgs builds a full argv', () => {
  const args = buildRunArgs({
    image: 'nginx:latest',
    name: 'web',
    rm: true,
    cpus: '2',
    memory: '512M',
    ports: ['8080:80', '127.0.0.1:8443:443/tcp'],
    env: ['FOO=bar baz'],
    volumes: ['/Users/me/site:/usr/share/nginx/html:ro'],
    command: 'nginx -g "daemon off;"',
  });
  assert.deepEqual(args, [
    'run', '--detach', '--name', 'web', '--rm', '--cpus', '2', '--memory', '512M',
    '--publish', '8080:80', '--publish', '127.0.0.1:8443:443/tcp',
    '--env', 'FOO=bar baz',
    '--volume', '/Users/me/site:/usr/share/nginx/html:ro',
    'nginx:latest', 'nginx', '-g', 'daemon off;',
  ]);
});

test('buildRunArgs requires an image and rejects bad options', () => {
  assert.throws(() => buildRunArgs({}), ValidationError);
  assert.throws(() => buildRunArgs(null), ValidationError);
  assert.throws(() => buildRunArgs({ image: 'a', ports: ['80'] }), ValidationError);
  assert.throws(() => buildRunArgs({ image: 'a', env: ['1BAD=x'] }), ValidationError);
  assert.throws(() => buildRunArgs({ image: 'a', cpus: 0 }), ValidationError);
  assert.throws(() => buildRunArgs({ image: 'a', memory: 'lots' }), ValidationError);
  assert.throws(() => buildRunArgs({ image: 'a', ports: '8080:80' }), ValidationError);
});

test('buildRunArgs ignores empty optional fields', () => {
  assert.deepEqual(buildRunArgs({ image: 'alpine', ports: [''], env: [], cpus: '', command: '' }),
    ['run', '--detach', 'alpine']);
});

test('parseTail defaults and bounds', () => {
  assert.equal(parseTail(undefined), 200);
  assert.equal(parseTail('0'), 0);
  assert.equal(parseTail('50'), 50);
  assert.throws(() => parseTail('-1'), ValidationError);
  assert.throws(() => parseTail('abc'), ValidationError);
});
