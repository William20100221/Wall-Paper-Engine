/*
 * Driftwall - Windows personalization app
 * Copyright (c) 2026 William (William20100221). Licensed under the MIT License.
 *
 * app.js - starts the UI: builds the sidebar, switches pages, keeps the shared
 * state up to date and handles drag-and-drop of files anywhere in the window.
 */
(function () {
  'use strict';
  const DW = window.DW;
  const { h } = DW;

  DW.api = window.driftwall;
  DW.views = DW.views || {};
  DW.state = null;

  const NAV = [
    { id: 'home', label: 'Home', icon: 'home' },
    { id: 'wallpapers', label: 'Wallpapers', icon: 'image' },
    { id: 'cursors', label: 'Cursors', icon: 'cursor' },
    { id: 'ai', label: 'AI Studio', icon: 'sparkles' },
    { id: 'calendar', label: 'Calendar', icon: 'calendar' },
    { id: 'automation', label: 'Automation', icon: 'clock' },
  ];
  const NAV_BOTTOM = [{ id: 'settings', label: 'Settings', icon: 'settings' }];

  let current = 'home';
  try { current = localStorage.getItem('dw.page') || 'home'; } catch { /* ignore */ }
  let pendingRender = false;

  // ---- Helpers available to every page ----------------------------------------
  DW.go = (page, params) => {
    current = page;
    DW.pageParams = params || null;
    try { localStorage.setItem('dw.page', page); } catch { /* ignore */ }
    DW.closeDrawer();
    renderAll();
    document.querySelector('.content')?.scrollTo(0, 0);
  };
  DW.item = (id) => DW.state.library.items.find((i) => i.id === id) || null;
  /** The item showing on the main monitor right now (live first, then static). */
  DW.currentItem = () => {
    const s = DW.state;
    const main = (s.displays || []).find((d) => d.primary);
    if (main && main.itemId) return DW.item(main.itemId);
    if (s.live.running && s.live.item) return DW.item(s.live.item.id) || s.live.item;
    const id = s.settings.static.currentItemId;
    return id ? DW.item(id) : null;
  };
  /** Re-renders the current page only (used after local UI changes). */
  DW.refresh = () => renderAll();

  // ---- Theme --------------------------------------------------------------------
  function applyTheme() {
    const s = DW.state;
    const pref = s.settings.appearance.theme;
    const dark = pref === 'dark' || (pref === 'system' && (s.darkMode || window.matchMedia('(prefers-color-scheme: dark)').matches));
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.documentElement.dataset.accent = s.settings.appearance.accent || 'indigo';
  }

  // ---- Shell ------------------------------------------------------------------------
  const root = document.getElementById('app');
  const sidebar = h('nav', { class: 'sidebar', 'aria-label': 'Main' });
  const header = h('div', { class: 'header' });
  const content = h('main', { class: 'content', id: 'content' });
  root.append(h('div', { class: 'app' }, sidebar, h('div', { class: 'main' }, header, content)));

  function navButton(n) {
    return h('button', {
      class: `nav-item ${current === n.id ? 'active' : ''}`,
      'aria-current': current === n.id ? 'page' : null,
      onclick: () => DW.go(n.id),
    }, DW.icon(n.icon), n.label);
  }

  function renderSidebar() {
    const s = DW.state;
    const item = DW.currentItem();
    const live = s.live;
    const statusText = live.running
      ? live.paused ? (live.autoPauseReason ? `Paused (${pauseReasonText(live.autoPauseReason)})` : 'Paused') : 'Live wallpaper playing'
      : item ? 'Picture wallpaper' : 'Not set by Driftwall';
    const thumb = h('div', { class: 'status-thumb' }, item ? DW.media(item, { live: false }) : null);
    const controls = live.running
      ? h('div', { class: 'row' },
        h('button', {
          class: 'btn sm tonal', style: { flex: 1 },
          onclick: (e) => DW.run(() => DW.api.live.pause(!live.userPaused), { button: e.currentTarget }),
        }, DW.icon(live.userPaused ? 'play' : 'pause'), live.userPaused ? 'Resume' : 'Pause'),
        h('button', { class: 'btn sm icon ghost', title: 'Stop live wallpaper', onclick: () => DW.run(() => DW.api.live.stop()) }, DW.icon('stop')))
      : null;

    DW.stopScenesIn(sidebar);
    sidebar.replaceChildren(
      h('div', { class: 'brand' },
        h('img', { class: 'brand-mark', src: '../../assets/icon.png', alt: '' }),
        h('div', null, h('div', { class: 'brand-name' }, 'Driftwall'), h('div', { class: 'brand-sub' }, 'Personalize Windows'))),
      h('div', { class: 'nav' }, NAV.map(navButton)),
      h('div', { class: 'sidebar-foot' },
        h('div', { class: 'nav', style: { marginBottom: '12px' } }, NAV_BOTTOM.map(navButton)),
        h('div', { class: 'status-card' },
          h('div', { class: 'status-row' }, thumb,
            h('div', { class: 'status-text' },
              h('div', { class: 'status-title' }, item ? item.name : 'Your desktop'),
              h('div', { class: 'status-sub' },
                h('span', { class: `dot ${live.running ? (live.paused ? 'paused' : 'on') : ''}` }), statusText))),
          controls)));
  }

  function pauseReasonText(r) {
    return { fullscreen: 'full-screen app', maximized: 'app maximised', battery: 'on battery', locked: 'screen locked' }[r] || r;
  }
  DW.pauseReasonText = pauseReasonText;

  function renderContent() {
    const view = DW.views[current] || DW.views.home;
    DW.stopScenesIn(content);
    const page = h('div', { class: 'page' });
    if (!DW.state.supported) {
      page.appendChild(h('div', { class: 'banner' }, DW.icon('info'),
        h('span', null, 'Preview mode: you are not on Windows, so applying wallpapers and cursors is turned off. Everything else works.')));
    }
    page.appendChild(view.render(DW.state));
    content.replaceChildren(page);
    header.textContent = '';
  }

  function renderAll() {
    if (!DW.state) return;
    applyTheme();
    renderSidebar();
    renderContent();
  }

  /** Called when the main process reports a change. */
  let lastLiveError = null;
  function onState(state) {
    // A live wallpaper that can't play (for example an unsupported video)
    // explains itself once, instead of silently showing black.
    if (state.live.error && state.live.error !== lastLiveError) DW.toast(state.live.error, 'error');
    lastLiveError = state.live.error;
    DW.state = state;
    applyTheme();
    renderSidebar();
    // Don't rebuild the page while the user is typing in it.
    const active = document.activeElement;
    if (active && content.contains(active) && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName) && active.type !== 'range' && active.type !== 'checkbox') {
      if (!pendingRender) {
        pendingRender = true;
        active.addEventListener('blur', () => { pendingRender = false; renderContent(); }, { once: true });
      }
      return;
    }
    const scroll = content.scrollTop;
    renderContent();
    content.scrollTop = scroll;
  }

  // ---- Drag & drop files anywhere ------------------------------------------------------
  const overlay = h('div', { class: 'drop-overlay' },
    h('div', { class: 'card' }, DW.icon('upload'), h('h3', null, 'Drop to add to your library'),
      h('p', { class: 'muted' }, 'Pictures, GIFs, videos, web pages, .cur / .ani cursors or cursor pack folders')));
  document.body.appendChild(overlay);
  // These listeners run in the "capture" phase, before the page's own drop
  // boxes (the AI reference picture, the cursor maker) see the event. That way
  // the overlay always goes away after a drop, and a file dropped on one of
  // those boxes is left to that box instead of also being added to the library.
  let dragDepth = 0;
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  const onPageDropzone = (e) => e.target instanceof Element && Boolean(e.target.closest('.dropzone'));
  window.addEventListener('dragenter', (e) => {
    if (!hasFiles(e)) return;
    dragDepth++;
    overlay.classList.toggle('show', !onPageDropzone(e));
  }, true);
  window.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) overlay.classList.remove('show'); }, true);
  window.addEventListener('dragover', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    overlay.classList.toggle('show', !onPageDropzone(e));
  }, true);
  window.addEventListener('drop', (e) => {
    dragDepth = 0;
    overlay.classList.remove('show');
    if (onPageDropzone(e)) return; // the drop box handles it
    e.preventDefault();
    const paths = [...(e.dataTransfer?.files || [])].map((f) => DW.api.pathForFile(f)).filter(Boolean);
    if (paths.length) DW.importPaths(paths);
  }, true);

  /** Imports files and reports what happened. */
  DW.importPaths = async (paths) => {
    const res = await DW.run(() => DW.api.library.importPaths(paths));
    if (res) reportImport(res);
  };
  function reportImport(res) {
    const parts = [];
    if (res.added.length) parts.push(`${res.added.length} file${res.added.length > 1 ? 's' : ''}`);
    if (res.sets.length) parts.push(`${res.sets.length} cursor set${res.sets.length > 1 ? 's' : ''}`);
    if (parts.length) DW.toast(`Added ${parts.join(' and ')} to your library`, 'success');
    for (const e of res.errors) DW.toast(e, 'error');
  }
  DW.reportImport = reportImport;

  // ---- Start ---------------------------------------------------------------------------
  DW.api.onState(onState);
  DW.api.getState().then((state) => {
    DW.state = state;
    if (!DW.views[current]) current = 'home';
    renderAll();
  }).catch((err) => {
    root.textContent = `Driftwall could not start: ${err.message}`;
  });
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => DW.state && applyTheme());
})();
