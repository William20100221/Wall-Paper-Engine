/*
 * Driftwall - Windows personalization app
 * Copyright (c) 2026 William (William20100221). Licensed under the MIT License.
 *
 * views/wallpapers.js - the wallpaper library: browse, filter, add, apply,
 * and the details panel with fit / motion / playback options.
 */
(function () {
  'use strict';
  const DW = window.DW;
  const { h } = DW;

  const ui = { filter: 'all', query: '', target: 'all' }; // target: 'all' or a monitor id

  const FILTERS = [
    { value: 'all', label: 'All' },
    { value: 'pictures', label: 'Pictures', icon: 'image' },
    { value: 'live', label: 'Live', icon: 'film' },
    { value: 'ai', label: 'AI made', icon: 'sparkles' },
    { value: 'fav', label: 'Favorites', icon: 'heart' },
  ];

  function matches(item) {
    if (item.kind === 'cursor') return false;
    if (ui.filter === 'pictures' && item.kind !== 'image') return false;
    if (ui.filter === 'live' && !DW.isLive(item)) return false;
    if (ui.filter === 'ai' && item.source !== 'ai') return false;
    if (ui.filter === 'fav' && !item.favorite) return false;
    if (ui.query && !item.name.toLowerCase().includes(ui.query.toLowerCase())) return false;
    return true;
  }

  /** Is this item showing on at least one monitor? */
  function isOnDesktop(item, state) {
    if (state.displays && state.displays.length) return state.displays.some((d) => d.itemId === item.id);
    if (state.live.running) return state.live.item && state.live.item.id === item.id;
    return state.settings.static.currentItemId === item.id;
  }

  /**
   * A little map of your monitors, laid out like Windows' Display settings.
   * With `onpick`, monitors can be clicked to choose one.
   */
  function monitorMap(state, { selected, onpick } = {}) {
    const list = state.displays || [];
    return h('div', { class: 'monitor-map', role: onpick ? 'group' : null, 'aria-label': 'Monitors' }, list.map((d) => {
      const [w, hh] = d.resolution.split(' x ').map(Number);
      const item = d.itemId ? DW.item(d.itemId) : null;
      return h(onpick ? 'button' : 'div', {
        class: `monitor-box ${selected === d.id ? 'selected' : ''}`,
        style: { aspectRatio: `${w || 16} / ${hh || 9}` },
        title: `${d.label} (${d.resolution})${item ? `: ${item.name}` : ''}`,
        onclick: onpick ? () => onpick(d.id) : null,
      }, item ? DW.media(item, {}) : null,
      h('span', { class: 'monitor-num' }, String(d.number)),
      d.primary ? h('span', { class: 'monitor-main' }, 'Main') : null);
    }));
  }
  DW.monitorMap = monitorMap;

  /** A wallpaper tile, used here and on the home page. */
  function mediaCard(item, state) {
    const thumbMedia = DW.media(item, { hoverPlay: true, fps: 24 });
    const thumb = h('div', { class: 'media-thumb' },
      thumbMedia,
      h('div', { class: 'media-badges' },
        DW.isLive(item) ? h('span', { class: 'badge glass' }, DW.icon('play'), DW.kindLabel(item)) : null,
        item.source === 'ai' ? h('span', { class: 'badge glass' }, DW.icon('sparkles'), 'AI') : null),
      isOnDesktop(item, state) ? h('span', { class: 'badge success current-ring' }, DW.icon('check'), 'On desktop') : null,
      h('div', { class: 'media-hover' },
        item.kind !== 'scene' ? h('button', {
          class: `glass-btn icon ${item.favorite ? 'fav-on' : ''}`, title: item.favorite ? 'Remove from favorites' : 'Add to favorites',
          onclick: (e) => { e.stopPropagation(); DW.run(() => DW.api.library.update(item.id, { favorite: !item.favorite })); },
        }, DW.icon('heart')) : null,
        h('button', {
          class: 'glass-btn', title: 'Set as wallpaper on every monitor',
          // Always the whole desktop: a monitor picked earlier in the details
          // panel isn't visible here, so it must not be used silently.
          onclick: (e) => { e.stopPropagation(); apply(item, { display: null }, e.currentTarget); },
        }, DW.icon('check'), 'Apply')));
    const card = h('article', {
      class: 'media-card', tabindex: '0', 'aria-label': `${item.name}, ${DW.kindLabel(item)}`,
      onclick: () => openDetails(item.id),
      onkeydown: (e) => { if (e.key === 'Enter') openDetails(item.id); },
      onmouseenter: () => { if (thumbMedia._runner) thumbMedia._runner.setPaused(false); },
      onmouseleave: () => { if (thumbMedia._runner) thumbMedia._runner.setPaused(true); },
    }, thumb, h('div', { class: 'media-meta' },
      h('span', { class: 'media-name' }, item.name),
      h('span', { class: 'media-type' }, item.source === 'builtin' && item.kind === 'scene' ? 'Built-in scene' : DW.kindLabel(item))));
    return card;
  }
  DW.mediaCard = mediaCard;

  function apply(item, opts, button) {
    const multi = (DW.state.displays || []).length > 1;
    const display = opts.display !== undefined ? opts.display : multi && ui.target !== 'all' ? ui.target : null;
    const where = display ? ` on monitor ${(DW.state.displays.find((d) => d.id === display) || {}).number || ''}` : '';
    const label = (DW.isLive(item) || opts.asLive ? 'Live wallpaper is on' : 'Wallpaper changed') + where;
    return DW.run(() => DW.api.wallpaper.apply(item.id, { ...opts, display }), { button, success: label });
  }

  // ---- Details panel ------------------------------------------------------------------
  function openDetails(id) {
    const state = DW.state;
    const item = DW.item(id);
    if (!item) return;
    const lv = state.settings.live;
    const inSlideshow = state.settings.slideshow.itemIds.includes(item.id);
    const setLive = (patch) => DW.run(() => DW.api.live.setOptions(patch));

    const nameInput = h('input', {
      class: 'input', value: item.name, 'aria-label': 'Name', disabled: item.kind === 'scene',
      onchange: (e) => DW.run(() => DW.api.library.update(item.id, { name: e.target.value.trim() || item.name })),
    });

    const options = [];
    const displays = state.displays || [];
    if (displays.length > 1) {
      if (ui.target !== 'all' && !displays.some((d) => d.id === ui.target)) ui.target = 'all';
      options.push(h('div', { class: 'field' }, h('label', null, 'Show on'),
        DW.segmented([{ value: 'all', label: 'All monitors' }, ...displays.map((d) => ({ value: d.id, label: `Monitor ${d.number}${d.primary ? ' (main)' : ''}` }))],
          ui.target, (v) => { ui.target = v; openDetails(id); }),
        monitorMap(state, { selected: ui.target === 'all' ? null : ui.target, onpick: (v) => { ui.target = v; openDetails(id); } })));
    }
    if (item.kind === 'image') {
      options.push(h('div', { class: 'field' }, h('label', null, 'Picture fit'),
        DW.select(state.fitModes.map((f) => ({ value: f, label: fitLabel(f) })), state.settings.static.fit,
          (v) => DW.run(() => DW.api.wallpaper.setFit(v)))));
      options.push(h('div', { class: 'field' }, h('label', null, 'Motion when used as a live wallpaper'),
        DW.segmented([
          { value: 'none', label: 'None' }, { value: 'drift', label: 'Drift' }, { value: 'zoom', label: 'Zoom' }, { value: 'breathe', label: 'Breathe' },
        ], lv.motion, (v) => { setLive({ motion: v }).then(() => openDetails(id)); })));
    }
    if (DW.isLive(item) || item.kind === 'image') {
      options.push(h('div', { class: 'field' }, h('label', null, 'Live fit'),
        DW.segmented([{ value: 'cover', label: 'Fill' }, { value: 'contain', label: 'Fit' }, { value: 'stretch', label: 'Stretch' }],
          lv.fit, (v) => { setLive({ fit: v }).then(() => openDetails(id)); })));
    }
    if (item.kind === 'video') {
      options.push(h('div', { class: 'field' }, h('label', null, 'Playback speed'),
        DW.segmented([0.5, 0.75, 1, 1.5, 2].map((v) => ({ value: v, label: `${v}x` })), lv.speed,
          (v) => { setLive({ speed: v }).then(() => openDetails(id)); })));
    }
    if (item.kind === 'scene') {
      options.push(h('div', { class: 'field' }, h('label', null, 'Smoothness (frames per second)'),
        DW.segmented([15, 30, 60].map((v) => ({ value: v, label: `${v} fps` })), lv.fps,
          (v) => { setLive({ fps: v }).then(() => openDetails(id)); }),
        h('span', { class: 'subtle' }, 'Lower uses less power.')));
    }

    const body = h('div', { class: 'stack' },
      h('div', { class: 'drawer-preview' }, DW.media(item, { live: true, fps: 30 })),
      h('div', { class: 'row' },
        h('button', { class: 'btn primary lg', style: { flex: 1 }, onclick: (e) => apply(item, {}, e.currentTarget) },
          DW.icon('check'), isOnDesktop(item, state) ? 'Apply again' : 'Set as wallpaper'),
        item.kind === 'image' ? h('button', {
          class: 'btn lg', title: 'Play this picture as a live wallpaper with gentle motion',
          onclick: (e) => apply(item, { asLive: true }, e.currentTarget),
        }, DW.icon('film'), 'Live') : null),
      item.kind === 'image' ? h('button', {
        class: 'btn', title: 'Show this picture when your PC is locked',
        onclick: (e) => DW.run(() => DW.api.wallpaper.setLockScreen(item.id), { button: e.currentTarget, success: 'Lock screen picture changed' }),
      }, DW.icon('monitor'), 'Use on lock screen') : null,
      h('div', { class: 'field' }, h('label', null, 'Name'), nameInput),
      ...options,
      h('div', { class: 'card' }, h('div', { class: 'list' },
        DW.listRow({
          icon: 'shuffle', title: 'Include in slideshow',
          control: DW.toggle(inSlideshow, (on) => {
            const ids = new Set(DW.state.settings.slideshow.itemIds);
            if (on) ids.add(item.id); else ids.delete(item.id);
            DW.run(() => DW.api.settings.update('slideshow', { itemIds: [...ids] }), { success: on ? 'Added to slideshow' : 'Removed from slideshow' });
          }, 'Include in slideshow'),
        }),
        item.kind !== 'scene' ? DW.listRow({
          icon: 'heart', title: 'Favorite',
          control: DW.toggle(item.favorite, (on) => DW.run(() => DW.api.library.update(item.id, { favorite: on })), 'Favorite'),
        }) : null)),
      h('dl', { class: 'kv' },
        h('dt', null, 'Type'), h('dd', null, DW.kindLabel(item)),
        item.size ? [h('dt', null, 'Size'), h('dd', null, DW.formatBytes(item.size))] : null,
        item.addedAt ? [h('dt', null, 'Added'), h('dd', null, new Date(item.addedAt).toLocaleDateString())] : null,
        h('dt', null, 'Source'), h('dd', null, { builtin: 'Comes with Driftwall', ai: 'Made with AI', import: 'Added by you' }[item.source] || item.source)),
      item.prompt ? h('div', { class: 'field' }, h('label', null, 'AI prompt'), h('div', { class: 'prompt-box' }, item.prompt)) : null,
      item.kind === 'web' ? h('p', { class: 'subtle' }, state.settings.live.allowWebInternet
        ? 'Web wallpapers run in a sandbox: they can animate but cannot read your files. Internet access is allowed in Settings.'
        : 'Web wallpapers run in a sandbox: they can animate but cannot read your files or use the internet (you can allow that in Settings).') : null,
      item.kind === 'video' ? h('p', { class: 'subtle' }, 'Tip: MP4 (H.264) and WebM play everywhere. HEVC (H.265) videos only play if your PC can decode them.') : null,
      item.kind !== 'scene' ? h('button', {
        class: 'btn danger', onclick: async () => {
          const ok = await DW.confirm({ title: 'Delete this wallpaper?', message: `"${item.name}" will be removed from your library.`, confirmLabel: 'Delete', danger: true });
          if (ok) { DW.closeDrawer(); DW.run(() => DW.api.library.remove(item.id), { success: 'Deleted' }); }
        },
      }, DW.icon('trash'), 'Delete from library') : null);

    DW.drawer({ title: 'Wallpaper details', body });
  }
  DW.openWallpaperDetails = openDetails;

  function fitLabel(f) {
    return { fill: 'Fill (recommended)', fit: 'Fit', stretch: 'Stretch', center: 'Center', tile: 'Tile', span: 'Span across monitors' }[f] || f;
  }

  // ---- Page -------------------------------------------------------------------------------
  function render(state) {
    const items = state.library.items.filter(matches)
      .sort((a, b) => (b.favorite - a.favorite) || (b.addedAt || 0) - (a.addedAt || 0));

    const search = h('div', { class: 'search' }, DW.icon('search'),
      h('input', { class: 'input', type: 'search', placeholder: 'Search wallpapers', value: ui.query, 'aria-label': 'Search wallpapers',
        oninput: (e) => { ui.query = e.target.value; updateGrid(); } }));

    const gridHost = h('div');
    function updateGrid() {
      const list = state.library.items.filter(matches).sort((a, b) => (b.favorite - a.favorite) || (b.addedAt || 0) - (a.addedAt || 0));
      DW.stopScenesIn(gridHost);
      gridHost.replaceChildren(list.length ? h('div', { class: 'media-grid' }, list.map((i) => mediaCard(i, state))) : emptyState());
    }
    gridHost.append(items.length ? h('div', { class: 'media-grid' }, items.map((i) => mediaCard(i, state))) : emptyState());

    return h('div', null,
      h('div', { class: 'page-head' },
        h('div', null, h('h1', null, 'Wallpapers'), h('p', null, 'Pictures stay still. Videos, GIFs, scenes and web pages play live behind your icons.')),
        h('div', { class: 'page-actions' },
          h('button', { class: 'btn tonal', onclick: () => DW.go('ai') }, DW.icon('sparkles'), 'Create with AI'),
          h('button', {
            class: 'btn primary', onclick: async (e) => {
              const res = await DW.run(() => DW.api.library.pickFiles('wallpaper'), { button: e.currentTarget });
              if (res) DW.reportImport(res);
            },
          }, DW.icon('plus'), 'Add files'))),
      h('div', { class: 'row wrap', style: { marginBottom: '18px' } },
        DW.segmented(FILTERS, ui.filter, (v) => { ui.filter = v; DW.refresh(); }),
        h('div', { class: 'spacer' }),
        search),
      gridHost,
      h('p', { class: 'subtle', style: { marginTop: '18px' } }, 'Tip: drag files from File Explorer anywhere into this window to add them.'));
  }

  function emptyState() {
    return h('div', { class: 'empty' },
      h('div', { class: 'empty-art' }, DW.icon('image')),
      h('h3', null, ui.query || ui.filter !== 'all' ? 'Nothing matches' : 'Your library is empty'),
      h('p', null, ui.query || ui.filter !== 'all' ? 'Try another filter or search.' : 'Add pictures or videos, or create one with AI.'));
  }

  DW.views = DW.views || {};
  DW.views.wallpapers = { render };
})();
