/*
 * Driftwall - Windows personalization app
 * Copyright (c) 2026 William (William20100221). Licensed under the MIT License.
 *
 * views/automation.js - slideshow, day & night wallpapers, the Windows
 * light / dark mode switch, the accent colour and the lock screen.
 */
(function () {
  'use strict';
  const DW = window.DW;
  const { h } = DW;

  const INTERVALS = [
    { value: 5, label: 'Every 5 minutes' }, { value: 15, label: 'Every 15 minutes' }, { value: 30, label: 'Every 30 minutes' },
    { value: 60, label: 'Every hour' }, { value: 180, label: 'Every 3 hours' }, { value: 720, label: 'Every 12 hours' }, { value: 1440, label: 'Every day' },
  ];

  /** Opens a picker to choose one wallpaper (or several, with `multi`). */
  function pickWallpapers({ title, selected, multi, onDone }) {
    const chosen = new Set(selected || []);
    const items = DW.state.library.items.filter((i) => i.kind !== 'cursor');
    const grid = h('div', { class: 'pick-grid' });
    function draw() {
      DW.stopScenesIn(grid);
      grid.replaceChildren(...items.map((i) => h('button', {
        class: `pick ${chosen.has(i.id) ? 'selected' : ''}`, title: i.name,
        onclick: () => {
          if (multi) { if (chosen.has(i.id)) chosen.delete(i.id); else chosen.add(i.id); draw(); } else { chosen.clear(); chosen.add(i.id); onDone([i.id]); m.close(); }
        },
      }, DW.media(i, {}), h('span', { class: 'check' }, DW.icon('check')))));
    }
    const m = DW.modal({
      title,
      description: multi ? 'Pick as many as you like.' : 'Pick one.',
      body: grid,
      footer: multi ? (close) => [
        h('button', { class: 'btn ghost', onclick: () => { chosen.clear(); draw(); } }, 'Clear'),
        h('button', { class: 'btn primary', onclick: () => { onDone([...chosen]); close(); } }, 'Done'),
      ] : null,
    });
    draw();
  }

  function itemPreview(id, placeholder, onclick) {
    const item = id ? DW.item(id) : null;
    return h('button', { class: 'btn', style: { height: '56px', padding: '0 14px 0 6px', borderRadius: '14px' }, onclick },
      h('div', { class: 'mini-thumb' }, item ? DW.media(item, {}) : null),
      h('span', null, item ? item.name : placeholder));
  }

  const ACCENT_PRESETS = ['#5b5bd6', '#0b84d8', '#0f9f6e', '#d97706', '#db2777', '#7c3aed', '#e11d48', '#475569'];

  /** Accent colour, light/dark mode and lock screen in one card. */
  function windowsCard(state) {
    const w = state.settings.windows;
    const setAccent = (mode, color, success) => DW.run(() => DW.api.theme.setAccent({ mode, color }), { success });
    const picker = h('input', {
      type: 'color', class: 'color-input', value: w.accentColor, 'aria-label': 'Pick any accent colour',
      onchange: (e) => setAccent('manual', e.target.value, 'Accent colour changed'),
    });
    return h('div', { class: 'card' },
      h('div', { class: 'card-pad', style: { paddingBottom: '8px' } },
        h('div', { class: 'card-head' }, h('div', null, h('h2', null, 'Windows colours'), h('p', null, 'Light or dark mode, the accent colour, and the lock screen.')))),
      h('div', { class: 'list' },
        DW.listRow({
          icon: 'palette', title: 'Colour mode', desc: 'Switch Windows itself between light and dark, right now',
          control: h('div', { class: 'row' },
            h('button', { class: 'btn sm', onclick: (e) => DW.run(() => DW.api.theme.setWindows('light'), { button: e.currentTarget, success: 'Windows is now in light mode' }) }, DW.icon('sun'), 'Light'),
            h('button', { class: 'btn sm', onclick: (e) => DW.run(() => DW.api.theme.setWindows('dark'), { button: e.currentTarget, success: 'Windows is now in dark mode' }) }, DW.icon('moon'), 'Dark')),
        }),
        DW.listRow({
          icon: 'sparkles', title: h('span', null, 'Accent colour ', h('span', { class: 'badge' }, 'Experimental')),
          desc: w.accentMode === 'auto' ? 'Follows your wallpaper: picked from its colours each time it changes'
            : w.accentMode === 'manual' ? 'A colour you chose' : 'Driftwall leaves the accent colour alone',
          control: DW.segmented([{ value: 'off', label: 'Off' }, { value: 'auto', label: 'From wallpaper' }, { value: 'manual', label: 'Choose' }],
            w.accentMode, (v) => setAccent(v, w.accentColor, v === 'auto' ? 'Accent colour now follows your wallpaper' : v === 'manual' ? 'Accent colour changed' : null)),
        }),
        w.accentMode === 'manual' ? h('div', { class: 'list-row' },
          h('div', { class: 'accent-swatches', style: { flexWrap: 'wrap' } },
            ACCENT_PRESETS.map((c) => h('button', {
              class: w.accentColor.toLowerCase() === c ? 'selected' : '', title: c, 'aria-label': `Accent ${c}`,
              style: { background: c, color: c }, onclick: () => setAccent('manual', c, 'Accent colour changed'),
            })),
            picker)) : null,
        w.accentMode === 'auto' ? h('div', { class: 'list-row' },
          h('span', { class: 'swatch-dot', style: { background: w.accentColor } }), h('span', { class: 'subtle' }, `Current accent: ${w.accentColor}`)) : null,
        DW.listRow({
          icon: 'monitor', title: 'Use new pictures on the lock screen too',
          desc: 'Every still picture you set as the wallpaper also appears when your PC is locked',
          control: DW.toggle(w.lockScreenSync, (v) => DW.run(() => DW.api.settings.update('windows', { lockScreenSync: v })), 'Lock screen follows wallpaper'),
        })));
  }

  function render(state) {
    const ss = state.settings.slideshow;
    const sc = state.settings.schedule;
    const upd = (section, patch) => DW.run(async () => {
      const res = await DW.api.settings.update(section, patch);
      // Only one of the two can change the wallpaper at a time.
      if (res && res.turnedOff === 'schedule') DW.toast('Day & night was turned off: only one of the two can change your wallpaper.', 'info');
      if (res && res.turnedOff === 'slideshow') DW.toast('The slideshow was turned off: only one of the two can change your wallpaper.', 'info');
      return res;
    });

    const slideItems = ss.itemIds.map((id) => DW.item(id)).filter(Boolean);
    const slideshow = h('div', { class: 'card' },
      h('div', { class: 'card-pad', style: { paddingBottom: '8px' } },
        h('div', { class: 'card-head' },
          h('div', null, h('h2', null, 'Slideshow'), h('p', null, 'Rotate through your favourite wallpapers automatically.')),
          DW.toggle(ss.enabled, (v) => {
            if (v && !ss.itemIds.length) { DW.toast('Choose some wallpapers for the slideshow first.', 'error'); DW.refresh(); return; }
            upd('slideshow', { enabled: v });
          }, 'Slideshow on'))),
      h('div', { class: 'list' },
        DW.listRow({ icon: 'clock', title: 'Change picture', control: DW.select(INTERVALS, ss.intervalMinutes, (v) => upd('slideshow', { intervalMinutes: Number(v) })) }),
        DW.listRow({ icon: 'shuffle', title: 'Shuffle', desc: 'Random order instead of in sequence', control: DW.toggle(ss.shuffle, (v) => upd('slideshow', { shuffle: v }), 'Shuffle') }),
        DW.listRow({
          icon: 'grid', title: `${slideItems.length} wallpaper${slideItems.length === 1 ? '' : 's'} in the slideshow`,
          desc: slideItems.slice(0, 4).map((i) => i.name).join(', ') + (slideItems.length > 4 ? '...' : ''),
          control: h('div', { class: 'row' },
            h('button', { class: 'btn sm', onclick: () => pickWallpapers({ title: 'Slideshow wallpapers', multi: true, selected: ss.itemIds, onDone: (ids) => upd('slideshow', { itemIds: ids, enabled: ids.length ? ss.enabled : false }) }) }, 'Choose'),
            h('button', { class: 'btn sm ghost', disabled: !slideItems.length, onclick: (e) => DW.run(() => DW.api.automation.nextSlide(), { button: e.currentTarget }) }, DW.icon('chevron'), 'Next')),
        })));

    const daynight = h('div', { class: 'card' },
      h('div', { class: 'card-pad', style: { paddingBottom: '8px' } },
        h('div', { class: 'card-head' },
          h('div', null, h('h2', null, 'Day & night'), h('p', null, 'A bright wallpaper by day, a calm one at night.')),
          DW.toggle(sc.enabled, (v) => upd('schedule', { enabled: v }), 'Day and night on'))),
      h('div', { class: 'list' },
        DW.listRow({
          icon: 'sun', title: 'Daytime', desc: h('span', null, 'Starts at ', timeInput(sc.dayStart, (v) => upd('schedule', { dayStart: v }))),
          control: itemPreview(sc.dayItemId, 'Choose', () => pickWallpapers({ title: 'Daytime wallpaper', selected: [sc.dayItemId], onDone: ([id]) => upd('schedule', { dayItemId: id }) })),
        }),
        DW.listRow({
          icon: 'moon', title: 'Night-time', desc: h('span', null, 'Starts at ', timeInput(sc.nightStart, (v) => upd('schedule', { nightStart: v }))),
          control: itemPreview(sc.nightItemId, 'Choose', () => pickWallpapers({ title: 'Night-time wallpaper', selected: [sc.nightItemId], onDone: ([id]) => upd('schedule', { nightItemId: id }) })),
        }),
        DW.listRow({
          icon: 'palette', title: 'Also switch Windows light / dark mode', desc: 'Light mode by day, dark mode at night',
          control: DW.toggle(sc.switchTheme, (v) => upd('schedule', { switchTheme: v }), 'Switch Windows theme'),
        })));

    return h('div', null,
      h('div', { class: 'page-head' }, h('div', null, h('h1', null, 'Automation'), h('p', null, 'Let your desktop change on its own. Driftwall keeps running in the tray to do this.'))),
      h('div', { class: 'grid-2' }, slideshow, daynight),
      h('p', { class: 'subtle', style: { marginTop: '10px' } }, 'Slideshow and Day & night both change the wallpaper on every monitor, so only one can be on at a time.'),
      h('div', { style: { marginTop: '16px' } }, windowsCard(state)));
  }

  function timeInput(value, onchange) {
    return h('input', { type: 'time', class: 'input', value, style: { width: '120px', height: '30px', display: 'inline-block', marginLeft: '6px' }, onchange: (e) => e.target.value && onchange(e.target.value), onclick: (e) => e.stopPropagation() });
  }

  DW.views = DW.views || {};
  DW.views.automation = { render };
})();
