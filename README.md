# Container Desk

A lightweight, Docker Desktop–style UI for Apple's [`container`](https://github.com/apple/container) CLI on macOS.

- **Containers**: list, start/stop/kill/delete, live CPU and memory, run new containers (ports, env, volumes, CPUs, memory)
- **Logs**: live streaming, filter with highlighting, tail size, boot log, wrap, download
- **Inspect / Stats**: raw JSON and per-container resource view
- **Images**: list, pull, run, delete, prune
- **Volumes / Networks**: list, create, delete
- **System**: engine status, versions, disk usage

## Stack

| Layer | Choice | Why |
|---|---|---|
| Backend | Node.js stdlib only (`http`, `child_process`) | Zero dependencies, no `npm install` |
| Frontend | Vanilla JS ES modules + CSS | No framework, no build step, ~60 KB total |
| Live logs | Server-sent events over `container logs -f` | Native `EventSource`, auto-cleanup on disconnect |

The server shells out to `/usr/local/bin/container` with an argv array (never a shell string) and reads its `--format json` output.

## Run

Requires Node 20+ and `container` installed with `container system start` done.

```bash
npm start            # opens http://localhost:7777
PORT=9000 npm start  # different port
npm test             # unit + HTTP tests
npm run coverage
```

Set `CONTAINER_BIN` to use a `container` binary somewhere other than `/usr/local/bin`.

## Security

The server can start and delete containers, so it is locked down:

- Listens on `127.0.0.1` only.
- Rejects requests with a non-loopback `Host` header (blocks DNS rebinding).
- Every API call needs a random per-launch token that is embedded in the page. Other websites can't read it, so they can't drive the API.
- All IDs, image refs, ports, env vars and mounts are validated, and values that look like flags (`-x`) are rejected.
- Strict Content-Security-Policy, and no `innerHTML`: container output is always rendered as text.

## Layout

```
bin/container-desk.js   entry point
src/runner.js           execFile/spawn wrapper around the CLI
src/validate.js         input validation and `run` argv builder
src/normalize.js        CLI JSON → UI shapes
src/api.js              routes and log streaming
src/server.js           HTTP, static files, token/host checks
public/                 index.html, style.css, js/{app,views,logs,dom,api}.js
test/                   node:test suites
```
