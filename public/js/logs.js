// Live log viewer backed by server-sent events.

import { api } from './api.js';
import { h, btn } from './dom.js';

const MAX_LINES = 5000;

export function createLogViewer(containerId) {
  const state = { lines: [], filter: '', follow: true, boot: false, tail: 500, autoscroll: true };
  let source = null;

  const out = h('pre', { class: 'log', tabindex: '0' });
  const status = h('span', { class: 'log-status' }, 'Connecting…');
  const search = h('input', { type: 'search', placeholder: 'Filter logs…', 'aria-label': 'Filter logs' });
  const tailSel = h('select', { 'aria-label': 'Lines' },
    ...[[100, 'Last 100'], [500, 'Last 500'], [2000, 'Last 2000'], [0, 'All']].map(([v, l]) =>
      h('option', { value: v, selected: v === state.tail }, l)));
  const followChk = h('input', { type: 'checkbox', checked: true });
  const bootChk = h('input', { type: 'checkbox' });
  const wrapChk = h('input', { type: 'checkbox', checked: true });

  search.addEventListener('input', () => { state.filter = search.value; render(); });
  tailSel.addEventListener('change', () => { state.tail = Number(tailSel.value); connect(); });
  followChk.addEventListener('change', () => { state.follow = followChk.checked; connect(); });
  bootChk.addEventListener('change', () => { state.boot = bootChk.checked; connect(); });
  wrapChk.addEventListener('change', () => out.classList.toggle('wrap-off', !wrapChk.checked));
  out.addEventListener('scroll', () => {
    state.autoscroll = out.scrollTop + out.clientHeight >= out.scrollHeight - 24;
  });

  const tools = h('div', { class: 'log-tools' },
    search, tailSel,
    h('label', { class: 'check' }, followChk, 'Follow'),
    h('label', { class: 'check' }, wrapChk, 'Wrap'),
    h('label', { class: 'check', title: 'Kernel and init output from VM boot' }, bootChk, 'Boot log'),
    btn('Clear', () => { state.lines = []; render(); }, 'sm'),
    btn('Download', download, 'sm'),
    status);

  const el = h('div', { class: 'log-wrap' }, tools, out);

  function setStatus(text, live = false) {
    status.textContent = text;
    status.classList.toggle('live', live);
  }

  function connect() {
    close();
    state.lines = [];
    render();
    setStatus('Connecting…');
    source = new EventSource(api.logsUrl(containerId, state));
    source.onopen = () => setStatus(state.follow ? 'Live' : 'Loaded', state.follow);
    source.addEventListener('lines', (e) => append(JSON.parse(e.data)));
    source.addEventListener('error', (e) => {
      if (e.data) append([`[error] ${JSON.parse(e.data).message}`], 'err');
    });
    source.addEventListener('end', () => {
      close();
      setStatus(state.follow ? 'Stream ended (container stopped?)' : `${state.lines.length} lines`);
    });
    source.onerror = () => {
      if (source && source.readyState === EventSource.CLOSED) setStatus('Disconnected');
    };
  }

  function append(lines, kind) {
    const tagged = lines.map((text) => ({ text, kind }));
    state.lines = [...state.lines, ...tagged].slice(-MAX_LINES);
    if (state.filter) return render();
    const frag = document.createDocumentFragment();
    for (const l of tagged) frag.append(lineEl(l));
    out.append(frag);
    while (out.childElementCount > MAX_LINES) out.firstElementChild.remove();
    scroll();
  }

  function lineEl({ text, kind }) {
    const span = h('span', { class: `ln ${kind || ''}` });
    const q = state.filter;
    if (!q) {
      span.textContent = text;
      return span;
    }
    const lower = text.toLowerCase();
    const needle = q.toLowerCase();
    let i = 0;
    for (let j = lower.indexOf(needle); j !== -1; j = lower.indexOf(needle, i)) {
      span.append(text.slice(i, j), h('mark', {}, text.slice(j, j + q.length)));
      i = j + q.length;
    }
    span.append(text.slice(i));
    return span;
  }

  function render() {
    const q = state.filter.toLowerCase();
    const visible = q ? state.lines.filter((l) => l.text.toLowerCase().includes(q)) : state.lines;
    out.replaceChildren(...visible.map(lineEl));
    if (!visible.length) {
      out.append(h('span', { class: 'ln sys' }, q ? 'No matching lines.' : 'No log output yet.'));
    }
    scroll();
  }

  function scroll() {
    if (state.autoscroll) out.scrollTop = out.scrollHeight;
  }

  function download() {
    const blob = new Blob([state.lines.map((l) => l.text).join('\n')], { type: 'text/plain' });
    const a = h('a', { href: URL.createObjectURL(blob), download: `${containerId}.log` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  function close() {
    if (source) source.close();
    source = null;
  }

  connect();
  return { el, destroy: close };
}
