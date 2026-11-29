/*
 * Driftwall - Windows personalization app
 * Copyright (c) 2026 William (William20100221). Licensed under the MIT License.
 *
 * views/home.js - the start page: what's on your desktop now, quick actions,
 * live playback controls and recently added wallpapers.
 */
(function () {
  'use strict';
  const DW = window.DW;
  const { h } = DW;

  const QUICK = [
    { page: 'wallpapers', icon: 'image', title: 'Change wallpaper', text: 'Pictures, videos, GIFs and scenes', color: 'linear-gradient(135deg,#6366f1,#8b5cf6)' },
    { page: 'cursors', icon: 'cursor', title: 'Change cursor', text: 'Packs, sizes, or make your own', color: 'linear-gradient(135deg,#0ea5e9,#22d3ee)' },
    { page: 'ai', icon: 'sparkles', title: 'Create with AI', text: 'Wallpapers and cursors from a prompt', color: 'linear-gradient(135deg,#ec4899,#f97316)' },
    { page: 'automation', icon: 'clock', title: 'Automate', text: 'Slideshow, day & night, dark mode', color: 'linear-gradient(135deg,#10b981,#84cc16)' },
  ];

  function render(state) {
    const item = DW.currentItem();
    const live = state.live;
    const hour = new Date().getHours();
    const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';

    const screen = h('div', { class: 'monitor-screen' },
      item ? DW.media(item, { live: !live.paused, fps: 30 }) : h('div', { style: { position: 'absolute', inset: 0, background: 'linear-gradient(135deg,#312e81,#0f172a)' } }),
      h('div', { class: 'monitor-fake-icons', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')),
      h('div', { class: 'monitor-overlay' },
        h('div', { style: { flex: 1, minWidth: 0 } },
          h('p', null, 'Now on your desktop'),
          h('h2', null, item ? item.name : 'Pick a wallpaper to get started')),
        item ? h('span', { class: 'badge glass' }, DW.isLive(item) ? DW.icon('play') : DW.icon('image'), DW.kindLabel(item)) : null,
        live.running && live.paused ? h('span', { class: 'badge glass' }, DW.icon('pause'), live.autoPauseReason ? `Paused: ${DW.pauseReasonText(live.autoPauseReason)}` : 'Paused') : null));

    const controls = h('div', { class: 'row wrap', style: { marginTop: '16px' } },
      live.running ? [
        h('button', { class: 'btn primary', onclick: (e) => DW.run(() => DW.api.live.pause(!live.userPaused), { button: e.currentTarget }) },
          DW.icon(live.userPaused ? 'play' : 'pause'), live.userPaused ? 'Resume' : 'Pause'),
        h('button', { class: 'btn', onclick: (e) => DW.run(() => DW.api.live.stop(), { button: e.currentTarget, success: 'Live wallpaper stopped' }) }, DW.icon('stop'), 'Stop live wallpaper'),
      ] : [
        h('button', { class: 'btn primary', onclick: () => DW.go('wallpapers') }, DW.icon('image'), 'Browse wallpapers'),
      ],
      h('button', { class: 'btn', onclick: () => DW.go('ai') }, DW.icon('sparkles'), 'Create with AI'),
      state.settings.slideshow.itemIds.length ? h('button', { class: 'btn ghost', onclick: (e) => DW.run(() => DW.api.automation.nextSlide(), { button: e.currentTarget }) }, DW.icon('shuffle'), 'Next in slideshow') : null);

    const quick = h('div', { class: 'quick-grid' }, QUICK.map((q) => h('button', { class: 'quick', onclick: () => DW.go(q.page) },
      h('div', { class: 'quick-icon', style: { background: q.color } }, DW.icon(q.icon)),
      h('div', null, h('b', null, q.title), h('span', null, q.text)))));

    const recent = state.library.items
      .filter((i) => i.kind !== 'cursor')
      .sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0))
      .slice(0, 8);

    return h('div', null,
      h('div', { class: 'page-head' },
        h('div', null, h('h1', null, greeting), h('p', null, 'Make Windows feel like yours: wallpapers, live scenes and cursors.'))),
      live.error ? h('div', { class: 'banner error', style: { marginBottom: '16px' } }, DW.icon('alert'), h('span', null, live.error)) : null,
      h('div', { class: 'hero' },
        h('div', null, h('div', { class: 'monitor' }, screen), controls),
        h('div', { class: 'stack' }, quick, (state.displays || []).length > 1 ? monitorsCard(state) : null, playbackCard(state))),
      h('div', { class: 'section-title' }, h('h2', null, 'Recently added'),
        h('button', { class: 'btn ghost sm', onclick: () => DW.go('wallpapers') }, 'See all', DW.icon('chevron'))),
      h('div', { class: 'strip' }, recent.map((i) => DW.mediaCard(i, state))));
  }

  /** What each monitor shows, with a way back to the main wallpaper. */
  function monitorsCard(state) {
    return h('div', { class: 'card' },
      h('div', { class: 'card-pad', style: { paddingBottom: '6px' } },
        h('h3', null, 'Your monitors'),
        h('p', { class: 'subtle' }, 'Open a wallpaper and choose "Show on" to give a monitor its own.'),
        h('div', { style: { marginTop: '10px' } }, DW.monitorMap(state))),
      h('div', { class: 'list' }, state.displays.map((d) => {
        const item = d.itemId ? DW.item(d.itemId) : null;
        return DW.listRow({
          icon: 'monitor',
          title: `Monitor ${d.number}${d.primary ? ' (main)' : ''}`,
          desc: `${d.resolution} · ${item ? item.name : 'Not set by Driftwall'}${d.custom ? ' · its own wallpaper' : ''}`,
          control: d.custom ? h('button', {
            class: 'btn sm', title: 'Show the same wallpaper as the other monitors',
            onclick: (e) => DW.run(() => DW.api.wallpaper.clearDisplay(d.id), { button: e.currentTarget, success: 'Back to the main wallpaper' }),
          }, 'Use main') : null,
        });
      })));
  }

  /** Live wallpaper playback options. */
  function playbackCard(state) {
    const lv = state.settings.live;
    const set = (patch) => DW.run(() => DW.api.live.setOptions(patch));
    return h('div', { class: 'card' },
      h('div', { class: 'card-pad', style: { paddingBottom: '6px' } },
        h('h3', null, 'Live wallpaper'),
        h('p', { class: 'subtle' }, 'Applies to videos, GIFs, scenes and pictures used with motion.')),
      h('div', { class: 'list' },
        DW.listRow({
          icon: lv.muted ? 'mute' : 'volume', title: 'Sound',
          control: h('div', { class: 'row' },
            DW.slider({ min: 0, max: 1, step: 0.05, value: lv.volume, label: 'Volume', format: (v) => `${Math.round(v * 100)}%`, onchange: (v) => set({ volume: v, muted: v === 0 }) }),
            DW.toggle(!lv.muted, (on) => set({ muted: !on }), 'Sound on')),
        }),
        DW.listRow({
          icon: 'maximize', title: 'Pause during full-screen apps', desc: 'Games and movies get all the power',
          control: DW.toggle(lv.pauseOnFullscreen, (v) => set({ pauseOnFullscreen: v }), 'Pause during full-screen apps'),
        }),
        DW.listRow({
          icon: 'cursor', title: 'Move with the mouse', desc: 'A gentle 3D parallax effect',
          control: DW.toggle(lv.mouseEffects, (v) => set({ mouseEffects: v }), 'Move with the mouse'),
        }),
        DW.listRow({
          icon: 'battery', title: 'Pause on battery', desc: 'Saves battery on laptops',
          control: DW.toggle(lv.pauseOnBattery, (v) => set({ pauseOnBattery: v }), 'Pause on battery'),
        })));
  }

  DW.views = DW.views || {};
  DW.views.home = { render };
})();
