/*
 * Driftwall - Windows personalization app
 * Copyright (c) 2026 William (William20100221). Licensed under the MIT License.
 *
 * views/automation.js - slideshow, day & night wallpapers, and the Windows
 * light / dark mode switch.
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

  function render(state) {
    const ss = state.settings.slideshow;
    const sc = state.settings.schedule;
    const upd = (section, patch) => DW.run(() => DW.api.settings.update(section, patch));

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

    const themeCard = h('div', { class: 'card card-pad' },
      h('div', { class: 'card-head' }, h('div', null, h('h2', null, 'Windows colour mode'), h('p', null, 'Switch Windows itself between light and dark, right now.'))),
      h('div', { class: 'row' },
        h('button', { class: 'btn', onclick: (e) => DW.run(() => DW.api.theme.setWindows('light'), { button: e.currentTarget, success: 'Windows is now in light mode' }) }, DW.icon('sun'), 'Light mode'),
        h('button', { class: 'btn', onclick: (e) => DW.run(() => DW.api.theme.setWindows('dark'), { button: e.currentTarget, success: 'Windows is now in dark mode' }) }, DW.icon('moon'), 'Dark mode')));

    return h('div', null,
      h('div', { class: 'page-head' }, h('div', null, h('h1', null, 'Automation'), h('p', null, 'Let your desktop change on its own. Driftwall keeps running in the tray to do this.'))),
      h('div', { class: 'grid-2' }, slideshow, daynight),
      h('div', { style: { marginTop: '16px' } }, themeCard),
      ss.enabled && sc.enabled ? h('p', { class: 'subtle', style: { marginTop: '14px' } }, 'Both are on: day & night switches at its set times, and the slideshow keeps rotating in between.') : null);
  }

  function timeInput(value, onchange) {
    return h('input', { type: 'time', class: 'input', value, style: { width: '120px', height: '30px', display: 'inline-block', marginLeft: '6px' }, onchange: (e) => e.target.value && onchange(e.target.value), onclick: (e) => e.stopPropagation() });
  }

  DW.views = DW.views || {};
  DW.views.automation = { render };
})();
