/* Small DOM + feedback helpers shared by every view. */

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value == null) continue;
    if (key === 'class') node.className = value;
    else if (key === 'html') node.innerHTML = value;
    else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else node.setAttribute(key, value);
  }
  for (const child of children.flat()) {
    if (child == null) continue;
    node.append(child.nodeType ? child : document.createTextNode(String(child)));
  }
  return node;
}

export function escapeHtml(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Escape first, then wrap query terms in <mark> so snippets stay safe. */
export function highlight(text, query) {
  const safe = escapeHtml(text);
  const terms = String(query || '')
    .split(/\s+/)
    .filter((t) => t.length > 2)
    .sort((a, b) => b.length - a.length);
  if (!terms.length) return safe;
  const pattern = new RegExp(`(${terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi');
  return safe.replace(pattern, '<mark>$1</mark>');
}

export function fmtTime(totalSeconds) {
  const clamped = Math.max(0, Math.floor(totalSeconds || 0));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** "Symphony No.5, Op.67 (Beethoven, Ludwig van)" → { work, composer } */
export function splitWorkTitle(title = '') {
  const match = title.match(/^(.*?)\s*\(([^()]+)\)\s*$/);
  if (!match) return { work: title.trim(), composer: '' };
  const [, work, author] = match;
  const parts = author.split(',').map((p) => p.trim()).filter(Boolean);
  const composer = parts.length >= 2 ? `${parts.slice(1).join(' ')} ${parts[0]}` : author.trim();
  return { work: work.trim(), composer };
}

export function imslpWorkUrl(title) {
  return `https://imslp.org/wiki/${encodeURIComponent(String(title).replace(/\s+/g, '_'))}`;
}

export function imslpFileUrl(index) {
  return `https://imslp.org/wiki/Special:ImagefromIndex/${encodeURIComponent(index)}`;
}

/* ------------------------------- Toasts ------------------------------- */

let toastHost;

export function toast(message, kind = 'info', ttl = 3600) {
  toastHost ||= document.getElementById('toasts');
  if (!toastHost) return;
  const node = el('div', { class: `toast${kind === 'error' ? ' is-error' : kind === 'good' ? ' is-good' : ''}`, role: 'status' }, message);
  toastHost.append(node);
  setTimeout(() => {
    node.style.opacity = '0';
    node.style.transform = 'translateY(6px)';
    node.style.transition = 'opacity .2s, transform .2s';
    setTimeout(() => node.remove(), 240);
  }, ttl);
}

/* ------------------------------- Modal ------------------------------- */

const modalRoot = () => document.getElementById('modalRoot');

export function openModal({ title, body, actions = [], width }) {
  const root = modalRoot();
  if (!root) return () => {};

  document.getElementById('modalTitle').textContent = title || '';
  const bodyHost = document.getElementById('modalBody');
  const actionHost = document.getElementById('modalActions');

  bodyHost.replaceChildren();
  if (typeof body === 'string') bodyHost.innerHTML = body;
  else if (body) bodyHost.append(body);

  actionHost.replaceChildren();
  for (const action of actions) {
    if (!action) continue;
    const node = el('button', {
      type: 'button',
      class: `btn ${action.variant === 'primary' ? 'btn-primary' : 'btn-ghost'}`,
      onclick: () => action.onClick?.(closeModal),
    }, action.label);
    actionHost.append(node);
  }

  const modalEl = root.querySelector('.modal');
  modalEl.style.width = width || '';

  root.hidden = false;
  root.querySelector('[data-close]')?.focus?.();

  if (root._onKey) document.removeEventListener('keydown', root._onKey);
  const onKey = (event) => {
    if (event.key === 'Escape') closeModal();
  };
  document.addEventListener('keydown', onKey);
  root._onKey = onKey;

  return closeModal;
}

export function closeModal() {
  const root = modalRoot();
  if (!root || root.hidden) return;
  root.hidden = true;
  if (root._onKey) document.removeEventListener('keydown', root._onKey);
  root._onKey = null;
}

export function initModal() {
  const root = modalRoot();
  if (!root) return;
  root.addEventListener('click', (event) => {
    if (event.target.closest('[data-close]')) closeModal();
  });
}

/** Promise-based text prompt (used for naming setlists). */
export function promptText({ title, label = 'Name', value = '', placeholder = '' }) {
  return new Promise((resolve) => {
    const input = el('input', { type: 'text', id: 'promptField', placeholder, value, class: 'prompt-input' });
    const wrap = el('div', {},
      el('p', { class: 'muted', style: 'font-size:.85rem;margin-bottom:6px' }, label),
      input,
    );
    const close = openModal({
      title,
      body: wrap,
      width: '420px',
      actions: [
        { label: 'Cancel', onClick: (done) => { resolve(null); done(); } },
        { label: 'Save', variant: 'primary', onClick: (done) => { resolve(input.value.trim() || null); done(); } },
      ],
    });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        resolve(input.value.trim() || null);
        close();
      }
    });
    requestAnimationFrame(() => input.focus());
  });
}
