// App shell: routing, polling, and the container detail drawer.

import { api } from './api.js';
import { h, $, btn, busy, toast, bytes, ago, shortImage } from './dom.js';
import { createLogViewer } from './logs.js';
import { containersView, imagesView, volumesView, networksView, systemView, deleteContainer } from './views.js';

const POLL_MS = 3000;
const VIEWS = {
  containers: { title: 'Containers', render: containersView, load: ['containers', 'stats'] },
  images: { title: 'Images', render: imagesView, load: ['images', 'containers'] },
  volumes: { title: 'Volumes', render: volumesView, load: ['volumes'] },
  networks: { title: 'Networks', render: networksView, load: ['networks'] },
  system: { title: 'System', render: systemView, load: ['system'] },
};

const state = {
  view: 'containers',
  filter: '',
  containers: [],
  stats: {},
  images: [],
  volumes: [],
  networks: [],
  system: null,
  selected: null,
  tab: 'logs',
  engineOk: null,
};

const drawer = { logs: null, inspectLoaded: false };

const ctx = {
  state,
  refresh,
  setFilter(v) { state.filter = v; renderBody(); },
  openDrawer,
  closeDrawer,
};

// ---------- Data ----------

const loaders = {
  containers: async () => { state.containers = await api.containers(); },
  stats: async () => {
    const list = await api.stats().catch(() => []);
    state.stats = Object.fromEntries(list.map((s) => [s.id, s]));
  },
  images: async () => { state.images = await api.images(); },
  volumes: async () => { state.volumes = await api.volumes(); },
  networks: async () => { state.networks = await api.networks(); },
  system: async () => { state.system = await api.system(); },
};

let inflight = null;
let queued = false;
async function refresh() {
  // A request already in flight may predate the action that asked for this
  // refresh, so run once more after it finishes.
  if (inflight) {
    queued = true;
    return inflight;
  }
  const needed = new Set(VIEWS[state.view].load);
  if (state.selected) { needed.add('containers'); needed.add('stats'); }
  inflight = Promise.all([...needed].map((k) => loaders[k]()))
    .then(() => setEngine(true))
    .catch((err) => { setEngine(false, err.message); })
    .finally(() => {
      inflight = null;
      renderBody();
      renderDrawer();
      updateCounts();
      if (queued) {
        queued = false;
        refresh();
      }
    });
  return inflight;
}

function setEngine(ok, message) {
  if (state.engineOk === ok && ok) return;
  state.engineOk = ok;
  const el = $('#engine');
  el.classList.toggle('ok', ok);
  el.classList.toggle('bad', !ok);
  $('#engine-text').textContent = ok ? 'Engine running' : 'Engine unreachable';
  el.title = ok ? '' : message || '';
  if (!ok) toast(`${message}\nIs the service running? Try: container system start`, 'error');
}

function updateCounts() {
  const running = state.containers.filter((c) => c.state === 'running').length;
  $('#count-containers').textContent = state.containers.length ? `${running}/${state.containers.length}` : '';
  $('#count-images').textContent = state.images.length || '';
}

// ---------- Views ----------

function setView(name) {
  if (!VIEWS[name]) name = 'containers';
  state.view = name;
  state.filter = '';
  document.querySelectorAll('#nav a').forEach((a) => a.classList.toggle('active', a.dataset.view === name));
  $('#view-title').textContent = VIEWS[name].title;
  const { toolbar } = VIEWS[name].render(ctx);
  $('#toolbar').replaceChildren(...toolbar);
  $('#view').replaceChildren();
  lastRenderKey = '';
  refresh();
}

let lastRenderKey = '';
function renderBody() {
  // Skip redraws when nothing visible changed, so hover/clicks aren't disrupted by polling.
  const key = JSON.stringify([state.view, state.filter, state.selected,
    ...VIEWS[state.view].load.map((k) => state[k])]);
  if (key === lastRenderKey) return;
  lastRenderKey = key;
  const { body } = VIEWS[state.view].render(ctx);
  const view = $('#view');
  const scroll = view.scrollTop;
  view.replaceChildren(body);
  view.scrollTop = scroll;
}

// ---------- Drawer ----------

function openDrawer(id, tab) {
  if (state.selected !== id) {
    destroyDrawerContent();
    state.selected = id;
  }
  if (tab) state.tab = tab;
  $('#drawer').hidden = false;
  showTab(state.tab, true);
  renderDrawer();
  renderBody();
}

function closeDrawer() {
  destroyDrawerContent();
  state.selected = null;
  $('#drawer').hidden = true;
  renderBody();
}

function destroyDrawerContent() {
  if (drawer.logs) drawer.logs.destroy();
  drawer.logs = null;
  drawer.inspectLoaded = false;
}

function showTab(tab, force = false) {
  if (state.tab === tab && !force && $('#drawer-body').childElementCount) return;
  state.tab = tab;
  document.querySelectorAll('#drawer-tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  const body = $('#drawer-body');
  if (tab === 'logs') {
    if (!drawer.logs) drawer.logs = createLogViewer(state.selected);
    body.replaceChildren(drawer.logs.el);
  } else if (tab === 'inspect') {
    loadInspect(body);
  } else {
    body.replaceChildren(statsPanel());
  }
}

async function loadInspect(body) {
  const pre = h('pre', { class: 'json' }, 'Loading…');
  body.replaceChildren(
    h('div', { class: 'log-tools' }, btn('Copy JSON', () => {
      navigator.clipboard.writeText(pre.textContent).then(() => toast('Copied'));
    }, 'sm')),
    pre);
  try {
    pre.textContent = JSON.stringify(await api.inspect(state.selected), null, 2);
  } catch (err) {
    pre.textContent = err.message;
  }
}

function statsPanel() {
  const c = state.containers.find((x) => x.id === state.selected);
  const s = state.stats[state.selected];
  if (!c) return h('div', { class: 'empty' }, 'Container not found.');
  const stat = (label, value, sub) => h('div', { class: 'stat' },
    h('div', { class: 'label' }, label), h('div', { class: 'value' }, value), sub ? h('div', { class: 'sub' }, sub) : null);
  const live = c.state === 'running' && s;
  return h('div', { class: 'view' },
    h('div', { class: 'grid' },
      stat('CPU', live ? `${s.cpuPercent.toFixed(2)}%` : '—', `${c.cpus || '?'} vCPU allocated`),
      stat('Memory', live ? bytes(s.memoryUsageBytes) : '—', live ? `of ${bytes(s.memoryLimitBytes)}` : bytes(c.memoryBytes)),
      stat('Network I/O', live ? `↓ ${bytes(s.networkRxBytes)}` : '—', live ? `↑ ${bytes(s.networkTxBytes)}` : ''),
      stat('Processes', live ? s.processes : '—'),
    ),
    h('div', { class: 'card' }, h('dl', { class: 'kv' },
      ...[['Image', c.image], ['Command', c.command], ['IP address', c.ip], ['Ports', c.ports.join(', ')],
        ['Created', c.created ? `${new Date(c.created).toLocaleString()} (${ago(c.created)})` : ''],
        ['Started', c.started ? new Date(c.started).toLocaleString() : '']]
        .flatMap(([k, v]) => [h('dt', {}, k), h('dd', { class: 'mono' }, v || '—')]))));
}

function renderDrawer() {
  if (!state.selected) return;
  const c = state.containers.find((x) => x.id === state.selected);
  $('#drawer-title').textContent = state.selected;
  $('#drawer-sub').replaceChildren(
    c ? h('span', { class: `badge ${c.state}` }, c.state) : h('span', { class: 'badge unknown' }, 'removed'),
    c ? `  ${shortImage(c.image)}${c.ip ? ` · ${c.ip}` : ''}` : '');
  const act = (action) => (e) => busy(e.currentTarget, async () => {
    try { await api.action(c.id, action); toast(`${action} ${c.id}`); } catch (err) { toast(err.message, 'error'); }
    await refresh();
    if (action === 'start' && drawer.logs && state.tab === 'logs') {
      drawer.logs.destroy();
      drawer.logs = null;
      showTab('logs', true);
    }
  });
  $('#drawer-actions').replaceChildren(...(c ? [
    c.state === 'running' ? btn('Stop', act('stop'), 'sm') : btn('Start', act('start'), 'sm primary'),
    c.state === 'running' ? btn('Kill', act('kill'), 'sm') : null,
    btn('Delete', () => deleteContainer(ctx, c), 'sm danger'),
  ].filter(Boolean) : []));
  if (state.tab === 'stats') $('#drawer-body').replaceChildren(statsPanel());
}

// ---------- Boot ----------

$('#drawer-close').addEventListener('click', closeDrawer);
$('#drawer-tabs').addEventListener('click', (e) => {
  const tab = e.target.closest('button')?.dataset.tab;
  if (tab) showTab(tab);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('#modal').open && state.selected) closeDrawer();
});
window.addEventListener('hashchange', () => setView(location.hash.slice(1)));

let timer = null;
function startPolling() {
  clearInterval(timer);
  timer = setInterval(() => { if (!document.hidden) refresh(); }, POLL_MS);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });

setView(location.hash.slice(1) || 'containers');
startPolling();
