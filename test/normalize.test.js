'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const normalize = require('../src/normalize');
const fx = require('./fixtures');

test('containers: flattens the CLI JSON', () => {
  const [c] = normalize.containers(fx.containers);
  assert.equal(c.id, 'uitest');
  assert.equal(c.image, 'docker.io/library/alpine:latest');
  assert.equal(c.state, 'running');
  assert.equal(c.ip, '192.168.64.3');
  assert.equal(c.command, 'sh -c echo hi');
  assert.equal(c.cpus, 4);
  assert.deepEqual(c.ports, ['8080→80/tcp']);
});

test('containers: tolerates sparse input', () => {
  assert.deepEqual(normalize.containers(null), []);
  const [c] = normalize.containers([{ id: 'x' }]);
  assert.equal(c.id, 'x');
  assert.equal(c.state, 'unknown');
  assert.equal(c.ip, '');
});

test('images: name, tag and size', () => {
  const [img] = normalize.images(fx.images);
  assert.equal(img.repository, 'docker.io/library/alpine');
  assert.equal(img.tag, 'latest');
  assert.equal(img.sizeBytes, 4206972);
  assert.deepEqual(img.platforms, ['linux/arm64/v8']);
});

test('splitRef handles registries with ports and digests', () => {
  assert.deepEqual(normalize.splitRef('localhost:5000/app'), ['localhost:5000/app', 'latest']);
  assert.deepEqual(normalize.splitRef('localhost:5000/app:v2'), ['localhost:5000/app', 'v2']);
  assert.equal(normalize.splitRef('alpine@sha256:abcdef')[0], 'alpine');
});

test('networks: marks builtin', () => {
  const [n] = normalize.networks(fx.networks);
  assert.deepEqual(n, {
    name: 'default', mode: 'nat', subnet: '192.168.64.0/24', gateway: '192.168.64.1', builtin: true,
  });
});

test('stats: converts utilization to percent', () => {
  const [s] = normalize.stats(fx.stats);
  assert.equal(s.id, 'uitest');
  assert.ok(Math.abs(s.cpuPercent - 0.13111670492012208) < 1e-9);
  assert.equal(s.memoryUsageBytes, 2797568);
});

test('volumes: reads name', () => {
  const [v] = normalize.volumes([{ id: 'data', configuration: { name: 'data', source: '/x', format: 'ext4', sizeInBytes: 512 } }]);
  assert.equal(v.name, 'data');
  assert.equal(v.source, '/x');
  assert.equal(v.format, 'ext4');
  assert.equal(v.capacityBytes, 512);
});
