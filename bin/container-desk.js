#!/usr/bin/env node
'use strict';

const { execFile } = require('node:child_process');
const { createRunner } = require('../src/runner');
const { createApi } = require('../src/api');
const { createServer } = require('../src/server');

const HOST = '127.0.0.1';
const port = Number(process.env.PORT || 7777);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error(`Invalid PORT: ${process.env.PORT}`);
  process.exit(1);
}

const { server } = createServer({ api: createApi(createRunner()), port });

server.on('error', (err) => {
  console.error(err.code === 'EADDRINUSE' ? `Port ${port} is already in use. Set PORT=<n>.` : err.message);
  process.exit(1);
});

server.listen(port, HOST, () => {
  const url = `http://localhost:${port}`;
  console.log(`Container Desk running at ${url}`);
  if (process.argv.includes('--open')) execFile('open', [url], () => {});
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => server.close(() => process.exit(0)));
}
