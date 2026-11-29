/*
 * Driftwall - Windows personalization app
 * Copyright (c) 2026 William (William20100221). Licensed under the MIT License.
 *
 * ui.js - small building blocks shared by every page: an element builder,
 * toasts, dialogs, the side drawer, switches, sliders and media previews.
 * No framework is used, so the app starts instantly and needs no build step.
 */
(function () {
  'use strict';
  const DW = (window.DW = window.DW || {});

  /**
   * Creates an element. h('button', { class: 'btn', onclick }, 'Save')
   * Attributes starting with "on" become event listeners; `style` may be an object.
   */
  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined || v === null || v === false) continue;
        if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
        else if (k === 'class') el.className = v;
        else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
        else if (k === 'dataset') Object.assign(el.dataset, v);
        else if (k in el && typeof v !== 'string') el[k] = v;
        else el.setAttribute(k, v === true ? '' : v);
      }
    }
    append(el, children);
    return el;
  }
  function append(el, children) {
    for (const c of children.flat(Infinity)) {
      if (c === null || c === undefined || c === false) continue;
      el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
    }
  }

  // ---- Toasts --------------------------------------------------------------
  function toast(message, type = 'info') {
    let host = document.querySelector('.toasts');
    if (!host) { host = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' }); document.body.appendChild(host); }
    const iconName = type === 'success' ? 'check' : type === 'error' ? 'alert' : 'info';
    const t = h('div', { class: `toast ${type}` }, DW.icon(iconName), h('span', null, message));
    host.appendChild(t);
    setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 220); }, type === 'error' ? 6000 : 3200);
  }

  /**
   * Runs an async action, shows a spinner on `button` meanwhile, and reports
   * errors as a toast. Returns the action's result (or undefined on error).
   */
  async function run(action, { button, success } = {}) {
    let restore;
    if (button) {
      const old = [...button.childNodes];
      const width = button.offsetWidth;
      button.disabled = true;
      button.style.minWidth = `${width}px`;
      button.replaceChildren(h('span', { class: 'spinner' }));
      restore = () => { button.disabled = false; button.replaceChildren(...old); button.style.minWidth = ''; };
    }
    try {
      const result = await action();
      if (success) toast(typeof success === 'function' ? success(result) : success, 'success');
      return result;
    } catch (err) {
      toast(err.message || String(err), 'error');
      return undefined;
    } finally {
      if (restore && button.isConnected) restore();
    }
  }

  // ---- Modal & drawer --------------------------------------------------------
  /** Opens a dialog. Returns { close, el }. `build(close)` returns the body. */
  function modal({ title, description, body, footer, size }) {
    const close = () => { scrim.remove(); document.removeEventListener('keydown', onKey); stopScenesIn(scrim); };
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    const scrim = h('div', { class: 'modal-scrim', onmousedown: (e) => { if (e.target === scrim) close(); } },
      h('div', { class: `modal ${size || ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
        h('div', { class: 'modal-head' },
          h('div', { style: { flex: 1 } }, h('h2', null, title), description ? h('p', null, description) : null),
          h('button', { class: 'btn ghost icon sm', title: 'Close', onclick: close }, DW.icon('x'))),
        h('div', { class: 'modal-body' }, typeof body === 'function' ? body(close) : body),
        footer ? h('div', { class: 'modal-foot' }, typeof footer === 'function' ? footer(close) : footer) : null));
    document.body.appendChild(scrim);
    document.addEventListener('keydown', onKey);
    const first = scrim.querySelector('input, textarea, select');
    if (first) setTimeout(() => first.focus(), 30);
    return { close, el: scrim };
  }

  /** Asks a yes/no question. Resolves true if the user confirms. */
  function confirmDialog({ title, message, confirmLabel = 'Confirm', danger = false }) {
    return new Promise((resolve) => {
      let done = false;
      const finish = (v, close) => { if (!done) { done = true; resolve(v); } close(); };
      const m = modal({
        title,
        size: 'sm',
        body: h('p', { class: 'muted' }, message),
        footer: (close) => [
          h('button', { class: 'btn ghost', onclick: () => finish(false, close) }, 'Cancel'),
          h('button', { class: `btn ${danger ? 'primary' : 'primary'}`, style: danger ? { background: 'var(--danger)' } : null, onclick: () => finish(true, close) }, confirmLabel),
        ],
      });
      const obs = new MutationObserver(() => { if (!m.el.isConnected) { obs.disconnect(); if (!done) { done = true; resolve(false); } } });
      obs.observe(document.body, { childList: true });
    });
  }

  let drawerEl = null;
  /** Opens the right-hand details panel. */
  function drawer({ title, body, actions }) {
    closeDrawer();
    const scrim = h('div', { class: 'drawer-scrim', onclick: closeDrawer });
    const panel = h('aside', { class: 'drawer', role: 'dialog', 'aria-label': title },
      h('div', { class: 'drawer-head' }, h('h2', { style: { flex: 1 } }, title), actions || null,
        h('button', { class: 'btn ghost icon sm', title: 'Close', onclick: closeDrawer }, DW.icon('x'))),
      h('div', { class: 'drawer-body' }, body));
    drawerEl = h('div', null, scrim, panel);
    document.body.appendChild(drawerEl);
    document.addEventListener('keydown', drawerKey);
    return drawerEl;
  }
  function drawerKey(e) { if (e.key === 'Escape') closeDrawer(); }
  function closeDrawer() {
    if (drawerEl) { stopScenesIn(drawerEl); drawerEl.remove(); drawerEl = null; }
    document.removeEventListener('keydown', drawerKey);
  }

  // ---- Controls ---------------------------------------------------------------
  function toggle(checked, onchange, label) {
    return h('label', { class: 'switch', title: label || '' },
      h('input', { type: 'checkbox', checked: Boolean(checked), 'aria-label': label || 'Toggle', onchange: (e) => onchange(e.target.checked) }),
      h('span'));
  }

  function slider({ min, max, step, value, format, onchange, oninput, label }) {
    const out = h('span', { class: 'range-value' }, format ? format(value) : value);
    const input = h('input', {
      type: 'range', class: 'range', min, max, step, value, 'aria-label': label || 'Slider',
      oninput: (e) => { out.textContent = format ? format(Number(e.target.value)) : e.target.value; if (oninput) oninput(Number(e.target.value)); },
      onchange: (e) => onchange && onchange(Number(e.target.value)),
    });
    return h('div', { class: 'range-wrap' }, input, out);
  }

  function segmented(options, value, onchange) {
    return h('div', { class: 'segmented', role: 'tablist' },
      options.map((o) => h('button', {
        class: o.value === value ? 'active' : '', role: 'tab', 'aria-selected': String(o.value === value),
        onclick: () => onchange(o.value),
      }, o.icon ? DW.icon(o.icon) : null, o.label)));
  }

  function select(options, value, onchange, attrs = {}) {
    return h('select', { class: 'select', ...attrs, onchange: (e) => onchange(e.target.value) },
      options.map((o) => h('option', { value: o.value, selected: o.value === value }, o.label)));
  }

  function listRow({ icon, title, desc, control }) {
    return h('div', { class: 'list-row' },
      icon ? h('div', { class: 'list-icon' }, DW.icon(icon)) : null,
      h('div', { class: 'grow' }, h('div', { class: 'title' }, title), desc ? h('div', { class: 'desc' }, desc) : null),
      control || null);
  }

  // ---- Media previews -------------------------------------------------------------
  const runners = new Set();

  /**
   * Builds a preview element for a library item.
   * @param {object} item
   * @param {{live?: boolean, hoverPlay?: boolean, fps?: number}} opts
   *   live: animate (video plays, scenes run); hoverPlay: video plays on hover
   */
  function media(item, opts = {}) {
    if (!item) return h('div', { class: 'shimmer', style: { position: 'absolute', inset: 0 } });
    if (item.kind === 'scene') {
      const canvas = h('canvas', { 'aria-label': item.name });
      requestAnimationFrame(() => {
        if (!canvas.isConnected) return;
        const r = window.DriftwallScenes.runScene(canvas, item.scene, { fps: opts.fps || 20, previewScale: 1 });
        if (!opts.live) setTimeout(() => r.setPaused(true), 60);
        canvas._runner = r;
        runners.add(r);
      });
      return canvas;
    }
    if (item.kind === 'video') {
      const v = h('video', { src: `${item.url}#t=0.5`, muted: true, loop: true, preload: 'metadata', playsInline: true });
      v.muted = true;
      if (opts.live) { v.autoplay = true; v.play().catch(() => {}); }
      if (opts.hoverPlay) {
        v.addEventListener('mouseenter', () => v.play().catch(() => {}));
        v.addEventListener('mouseleave', () => v.pause());
      }
      // Say so when this PC can't decode the video (often HEVC / H.265).
      v.addEventListener('error', () => {
        if (v.parentElement && !v.parentElement.querySelector('.media-error')) {
          v.after(h('div', { class: 'media-error', title: 'Convert it to MP4 (H.264) or WebM to use it' }, DW.icon('alert'), 'Can\'t play this video format'));
        }
      });
      return v;
    }
    if (item.kind === 'web') {
      return h('iframe', { src: item.url, sandbox: 'allow-scripts', tabindex: '-1', loading: 'lazy', title: item.name });
    }
    if (item.kind === 'cursor') return h('img', { src: item.previewUrl || item.url, alt: item.name, draggable: false });
    return h('img', { src: item.url, alt: item.name, loading: 'lazy', draggable: false });
  }

  /** Stops scene animations inside an element that is being removed. */
  function stopScenesIn(root) {
    for (const c of root.querySelectorAll('canvas')) {
      if (c._runner) { c._runner.stop(); runners.delete(c._runner); c._runner = null; }
    }
  }

  const KIND_LABEL = { image: 'Picture', gif: 'GIF', video: 'Video', scene: 'Scene', web: 'Web', cursor: 'Cursor' };
  const LIVE_KINDS = ['gif', 'video', 'scene', 'web'];
  function kindLabel(item) { return KIND_LABEL[item.kind] || item.kind; }
  function isLive(item) { return LIVE_KINDS.includes(item.kind); }

  function formatBytes(n) {
    if (!n) return '-';
    const u = ['B', 'KB', 'MB', 'GB'];
    let i = 0;
    while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
    return `${n.toFixed(i ? 1 : 0)} ${u[i]}`;
  }

  /** The gradient used for template thumbnails and quick-action tiles. */
  function gradientFor(seed) {
    let x = 0;
    for (const ch of String(seed)) x = (x * 31 + ch.charCodeAt(0)) >>> 0;
    const a = x % 360;
    const b = (a + 50 + (x % 70)) % 360;
    return `linear-gradient(135deg, hsl(${a} 75% 62%), hsl(${b} 70% 48%))`;
  }

  Object.assign(DW, {
    h, toast, run, modal, confirm: confirmDialog, drawer, closeDrawer, toggle, slider, segmented, select, listRow,
    media, stopScenesIn, kindLabel, isLive, formatBytes, gradientFor, LIVE_KINDS,
  });
})();
