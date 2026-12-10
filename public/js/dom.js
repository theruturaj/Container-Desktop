// Tiny DOM helpers. All text goes through textContent, never innerHTML,
// so container output and names can't inject markup.

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export const $ = (sel, root = document) => root.querySelector(sel);

export function btn(label, onClick, cls = '', attrs = {}) {
  return h('button', { type: 'button', class: `btn ${cls}`.trim(), onClick, ...attrs }, label);
}

/** Run an async action while disabling the button and showing a spinner. */
export async function busy(button, fn) {
  const original = [...button.childNodes];
  button.disabled = true;
  button.replaceChildren(h('span', { class: 'spin' }));
  try {
    return await fn();
  } finally {
    button.disabled = false;
    button.replaceChildren(...original);
  }
}

export function toast(message, type = 'info', ms = 3500) {
  const el = h('div', { class: `toast ${type}` }, message);
  $('#toasts').append(el);
  setTimeout(() => el.remove(), type === 'error' ? ms * 2 : ms);
}

export function confirmDialog(title, message, okLabel = 'Delete') {
  return openModal({
    title,
    body: [h('p', { class: 'flush' }, message)],
    okLabel,
    okClass: 'danger',
    onSubmit: () => true,
  });
}

/**
 * Show the shared <dialog>. `onSubmit(form)` returns a value to resolve with,
 * or throws to keep the dialog open and show the error.
 */
export function openModal({ title, body, okLabel = 'OK', okClass = 'primary', onSubmit }) {
  const dialog = $('#modal');
  const form = $('#modal-form');
  return new Promise((resolve) => {
    const ok = h('button', { type: 'submit', class: `btn ${okClass}`, value: 'ok' }, okLabel);
    const cancel = h('button', { type: 'button', class: 'btn', onClick: () => dialog.close() }, 'Cancel');
    // The dialog sits in the top layer, above toasts, so errors render inline.
    const error = h('div', { class: 'modal-error', role: 'alert', hidden: true });
    form.replaceChildren(
      h('div', { class: 'modal-head' }, title),
      h('div', { class: 'modal-body' }, body, error),
      h('div', { class: 'modal-foot' }, cancel, ok),
    );
    let result = null;
    form.onsubmit = async (e) => {
      e.preventDefault();
      error.hidden = true;
      try {
        result = await busy(ok, () => onSubmit(form));
        dialog.close();
      } catch (err) {
        error.textContent = err.message;
        error.hidden = false;
      }
    };
    dialog.onclose = () => resolve(result);
    dialog.showModal();
    const firstInput = form.querySelector('input');
    if (firstInput) firstInput.focus();
  });
}

export function field(label, input, hint) {
  return h('label', { class: 'field' }, h('span', {}, label), input, hint ? h('span', { class: 'hint' }, hint) : null);
}

export function emptyState(...lines) {
  return h('div', { class: 'card' }, h('div', { class: 'empty' }, ...lines));
}

// Formatting
export function bytes(n) {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(v < 10 && i ? 1 : 0)} ${units[i]}`;
}

export function ago(iso) {
  if (!iso) return '—';
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return `${Math.floor(s)}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export const shortImage = (ref) => ref.replace(/^docker\.io\/(library\/)?/, '');
