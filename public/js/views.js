// One render function per sidebar view. Each returns { toolbar, body }.

import { api } from './api.js';
import { h, btn, busy, toast, confirmDialog, openModal, field, emptyState, bytes, ago, shortImage } from './dom.js';

const RUNNING = 'running';

// ---------- Containers ----------

export function containersView(ctx) {
  const { containers, stats, filter, selected } = ctx.state;
  const q = filter.toLowerCase();
  const rows = containers
    .filter((c) => !q || c.id.toLowerCase().includes(q) || c.image.toLowerCase().includes(q))
    .sort((a, b) => (a.state === RUNNING ? 0 : 1) - (b.state === RUNNING ? 0 : 1) || a.id.localeCompare(b.id));

  const search = h('input', {
    type: 'search', placeholder: 'Search containers', value: filter, 'aria-label': 'Search containers',
    onInput: (e) => ctx.setFilter(e.target.value),
  });
  // The toolbar is built once per view switch, so read state at click time.
  const toolbar = [
    search,
    btn('Stop all', (e) => {
      const running = ctx.state.containers.filter((c) => c.state === RUNNING);
      if (!running.length) return toast('No running containers');
      return bulk(e.currentTarget, running, 'stop');
    }),
    btn('+ Run container', () => runDialog(ctx), 'primary'),
  ];

  if (!containers.length) {
    return { toolbar, body: emptyState(
      h('p', {}, 'No containers yet.'),
      h('p', {}, 'Click ', h('b', {}, '+ Run container'), ' or try ', h('code', {}, 'container run -d nginx')),
    ) };
  }

  const table = h('table', {},
    h('thead', {}, h('tr', {}, [['Name'], ['Image'], ['Status'], ['IP / Ports'], ['CPU'], ['Memory', 'hide-sm'], ['Started', 'hide-sm'], ['']]
      .map(([t, cls]) => h('th', { class: cls }, t)))),
    h('tbody', {}, rows.map((c) => containerRow(ctx, c, stats[c.id], c.id === selected))),
  );
  return { toolbar, body: h('div', { class: 'card' }, table) };

  async function bulk(button, list, action) {
    await busy(button, () => Promise.allSettled(list.map((c) => api.action(c.id, action))));
    toast(`Sent ${action} to ${list.length} container(s)`);
    ctx.refresh();
  }
}

function containerRow(ctx, c, s, isSelected) {
  const isRunning = c.state === RUNNING;
  const act = (action, label) => (e) => {
    e.stopPropagation();
    return busy(e.currentTarget, async () => {
      try {
        await api.action(c.id, action);
        toast(`${label} ${c.id}`);
      } catch (err) { toast(err.message, 'error'); }
      ctx.refresh();
    });
  };
  const memPct = s && s.memoryLimitBytes ? (s.memoryUsageBytes / s.memoryLimitBytes) * 100 : 0;
  const memBar = h('div', { class: 'bar' }, h('i'));
  memBar.firstChild.style.width = `${Math.min(100, memPct).toFixed(1)}%`;

  return h('tr', { class: `clickable ${isSelected ? 'selected' : ''}`, onClick: () => ctx.openDrawer(c.id) },
    h('td', {}, h('div', { class: 'name' }, c.id), h('div', { class: 'muted small mono truncate' }, c.command)),
    h('td', { class: 'truncate', title: c.image }, shortImage(c.image)),
    h('td', {}, h('span', { class: `badge ${c.state}` }, c.state)),
    h('td', { class: 'mono' }, c.ip || '—', c.ports.length ? h('div', { class: 'muted' }, c.ports.join(', ')) : null),
    h('td', { class: 'mono' }, isRunning && s ? `${s.cpuPercent.toFixed(1)}%` : '—'),
    h('td', { class: 'mono hide-sm' }, isRunning && s ? [bytes(s.memoryUsageBytes), memBar] : '—'),
    h('td', { class: 'muted hide-sm' }, isRunning ? ago(c.started) : '—'),
    h('td', { class: 'actions' },
      isRunning
        ? btn('Stop', act('stop', 'Stopped'), 'sm')
        : btn('Start', act('start', 'Started'), 'sm'),
      btn('Logs', (e) => { e.stopPropagation(); ctx.openDrawer(c.id, 'logs'); }, 'sm'),
      btn('Delete', (e) => { e.stopPropagation(); deleteContainer(ctx, c); }, 'sm danger'),
    ),
  );
}

export async function deleteContainer(ctx, c) {
  const running = c.state === RUNNING;
  const ok = await confirmDialog(`Delete ${c.id}?`,
    running ? 'This container is running. It will be force-stopped and removed.' : 'The container will be removed.');
  if (!ok) return;
  try {
    await api.remove(c.id, running);
    toast(`Deleted ${c.id}`);
    if (ctx.state.selected === c.id) ctx.closeDrawer();
  } catch (err) { toast(err.message, 'error'); }
  ctx.refresh();
}

export function runDialog(ctx, image = '') {
  const input = (name, attrs = {}) => h('input', { name, autocomplete: 'off', spellcheck: false, ...attrs });
  const area = (name, placeholder) => h('textarea', { name, rows: 2, placeholder, class: 'mono', spellcheck: false });
  const lines = (v) => v.split(/[\n,]/).map((s) => s.trim()).filter(Boolean);
  return openModal({
    title: 'Run a new container',
    okLabel: 'Run',
    body: [
      field('Image *', input('image', { value: image, placeholder: 'nginx:latest', required: true })),
      h('div', { class: 'row' },
        field('Name', input('name', { placeholder: 'auto-generated' })),
        field('Command', input('command', { placeholder: 'image default' }))),
      field('Ports', input('ports', { placeholder: '8080:80, 127.0.0.1:5432:5432' }), 'host:container, comma separated'),
      field('Environment', area('env', 'KEY=value (one per line)')),
      field('Volumes', area('volumes', '/host/path:/container/path[:ro] (one per line)')),
      h('div', { class: 'row' },
        field('CPUs', input('cpus', { placeholder: '4', inputmode: 'numeric' })),
        field('Memory', input('memory', { placeholder: '1G' }))),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'rm' }), 'Remove when it exits (--rm)'),
    ],
    onSubmit: async (form) => {
      const f = new FormData(form);
      const spec = {
        image: f.get('image').trim(),
        name: f.get('name').trim() || undefined,
        command: f.get('command').trim(),
        ports: lines(f.get('ports')),
        env: f.get('env').split('\n').map((s) => s.trim()).filter(Boolean),
        volumes: lines(f.get('volumes')),
        cpus: f.get('cpus').trim(),
        memory: f.get('memory').trim(),
        rm: f.get('rm') === 'on',
      };
      toast(`Starting ${spec.image}… (pulls the image if needed)`);
      const { id } = await api.run(spec);
      toast(`Started ${id}`);
      ctx.refresh();
      return id;
    },
  });
}

// ---------- Images ----------

export function imagesView(ctx) {
  const { images, filter } = ctx.state;
  const q = filter.toLowerCase();
  const rows = images.filter((i) => !q || i.reference.toLowerCase().includes(q));
  const used = new Set(ctx.state.containers.map((c) => c.image));

  const toolbar = [
    h('input', { type: 'search', placeholder: 'Search images', value: filter, onInput: (e) => ctx.setFilter(e.target.value) }),
    btn('Prune unused', async (e) => {
      const ok = await confirmDialog('Prune unused images?', 'Removes images not referenced by any container.', 'Prune');
      if (!ok) return;
      await busy(e.currentTarget, async () => {
        try { await api.pruneImages(); toast('Pruned unused images'); } catch (err) { toast(err.message, 'error'); }
      });
      ctx.refresh();
    }),
    btn('Pull image', () => pullDialog(ctx), 'primary'),
  ];

  if (!images.length) return { toolbar, body: emptyState(h('p', {}, 'No images. Pull one to get started.')) };

  const table = h('table', {},
    h('thead', {}, h('tr', {}, ['Repository', 'Tag', 'Image ID', 'Platform', 'Created', 'Size', ''].map((t) => h('th', {}, t)))),
    h('tbody', {}, rows.map((img) => h('tr', {},
      h('td', {}, h('span', { class: 'name' }, shortImage(img.repository)),
        used.has(img.reference) ? h('span', { class: 'badge running', title: 'Used by a container' }, 'in use') : null),
      h('td', { class: 'mono' }, img.tag),
      h('td', { class: 'mono muted' }, img.id.slice(0, 12)),
      h('td', { class: 'muted small' }, img.platforms.join(', ')),
      h('td', { class: 'muted' }, ago(img.created)),
      h('td', { class: 'mono' }, bytes(img.sizeBytes)),
      h('td', { class: 'actions' },
        btn('Run', () => runDialog(ctx, shortImage(img.reference)), 'sm'),
        btn('Delete', async () => {
          if (!(await confirmDialog(`Delete ${shortImage(img.reference)}?`, 'The image will be removed from local storage.'))) return;
          try { await api.removeImage(img.reference); toast('Image deleted'); } catch (err) { toast(err.message, 'error'); }
          ctx.refresh();
        }, 'sm danger')),
    ))),
  );
  return { toolbar, body: h('div', { class: 'card' }, table) };
}

function pullDialog(ctx) {
  return openModal({
    title: 'Pull an image',
    okLabel: 'Pull',
    body: [field('Reference', h('input', { name: 'ref', placeholder: 'nginx:latest or ghcr.io/org/app:tag', required: true, spellcheck: false }),
      'Large images can take a few minutes.')],
    onSubmit: async (form) => {
      const ref = new FormData(form).get('ref').trim();
      await api.pull(ref);
      toast(`Pulled ${ref}`);
      ctx.refresh();
      return ref;
    },
  });
}

// ---------- Volumes & networks ----------

function namedResourceView(ctx, { items, noun, columns, row, create, remove, canDelete = () => true }) {
  const toolbar = [btn(`+ New ${noun}`, () => openModal({
    title: `Create ${noun}`,
    okLabel: 'Create',
    body: [field('Name', h('input', { name: 'name', required: true, spellcheck: false, placeholder: `my-${noun}` }))],
    onSubmit: async (form) => {
      const name = new FormData(form).get('name').trim();
      await create(name);
      toast(`Created ${noun} ${name}`);
      ctx.refresh();
      return name;
    },
  }), 'primary')];

  if (!items.length) return { toolbar, body: emptyState(h('p', {}, `No ${noun}s.`)) };
  const table = h('table', {},
    h('thead', {}, h('tr', {}, [...columns, ''].map((t) => h('th', {}, t)))),
    h('tbody', {}, items.map((it) => h('tr', {}, ...row(it).map((c) => h('td', {}, c)),
      h('td', { class: 'actions' }, canDelete(it) ? btn('Delete', async () => {
        if (!(await confirmDialog(`Delete ${noun} ${it.name}?`, 'This cannot be undone.'))) return;
        try { await remove(it.name); toast(`Deleted ${it.name}`); } catch (err) { toast(err.message, 'error'); }
        ctx.refresh();
      }, 'sm danger') : h('span', { class: 'muted small' }, 'built-in'))))),
  );
  return { toolbar, body: h('div', { class: 'card' }, table) };
}

export const volumesView = (ctx) => namedResourceView(ctx, {
  items: ctx.state.volumes,
  noun: 'volume',
  columns: ['Name', 'Driver', 'Format', 'Capacity', 'Created'],
  row: (v) => [h('span', { class: 'name' }, v.name), v.driver, v.format || '—', bytes(v.capacityBytes), ago(v.created)],
  create: api.createVolume,
  remove: api.removeVolume,
});

export const networksView = (ctx) => namedResourceView(ctx, {
  items: ctx.state.networks,
  noun: 'network',
  columns: ['Name', 'Mode', 'Subnet', 'Gateway'],
  row: (n) => [h('span', { class: 'name' }, n.name), n.mode, h('span', { class: 'mono' }, n.subnet), h('span', { class: 'mono' }, n.gateway)],
  create: api.createNetwork,
  remove: api.removeNetwork,
  canDelete: (n) => !n.builtin,
});

// ---------- System ----------

export function systemView(ctx) {
  const sys = ctx.state.system;
  if (!sys) return { toolbar: [], body: emptyState('Loading…') };
  const { status: st, disk } = sys;
  const stat = (label, value, sub) => h('div', { class: 'stat' },
    h('div', { class: 'label' }, label), h('div', { class: 'value' }, value), sub ? h('div', { class: 'sub' }, sub) : null);
  const d = (k) => (disk && disk[k]) || {};
  return {
    toolbar: [btn('Refresh', () => ctx.refresh())],
    body: h('div', {},
      h('div', { class: 'grid' },
        stat('Engine', st.status, `v${st.server && st.server.version}`),
        stat('Containers', `${st.resources.containersRunning} / ${st.resources.containersTotal}`, 'running / total'),
        stat('Images', d('images').total ?? st.resources.images, `${bytes(d('images').sizeInBytes)} · ${bytes(d('images').reclaimable)} reclaimable`),
        stat('Container storage', bytes(d('containers').sizeInBytes), `${d('containers').total ?? 0} containers`),
        stat('Volumes', d('volumes').total ?? 0, bytes(d('volumes').sizeInBytes)),
        stat('Host', `${st.host.cpus} CPUs`, st.host.architecture),
      ),
      h('h2', {}, 'Details'),
      h('div', { class: 'card' }, h('dl', { class: 'kv' },
        ...[['CLI version', st.client.version], ['Server version', st.server.version], ['Commit', st.server.commit],
          ['macOS', st.host.operatingSystem], ['App data', st.paths.appRoot], ['Install root', st.paths.installRoot]]
          .flatMap(([k, v]) => [h('dt', {}, k), h('dd', { class: 'mono' }, v || '—')]))),
    ),
  };
}
