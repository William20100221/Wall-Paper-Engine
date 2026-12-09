/*
 * Driftwall - Windows personalization app
 * Copyright (c) 2026 William (William20100221). Licensed under the MIT License.
 *
 * views/settings.js - general options, appearance, AI keys and models,
 * performance, your data, and the About / copyright section.
 */
(function () {
  'use strict';
  const DW = window.DW;
  const { h } = DW;
  const ACCENTS = [
    { id: 'indigo', color: '#5b5bd6' }, { id: 'ocean', color: '#0b84d8' }, { id: 'rose', color: '#db2777' },
    { id: 'emerald', color: '#0f9f6e' }, { id: 'amber', color: '#d97706' },
  ];
  const drafts = {};

  function section(title, desc, ...rows) {
    return h('div', { class: 'card' },
      h('div', { class: 'card-pad', style: { paddingBottom: '6px' } }, h('h2', null, title), desc ? h('p', { class: 'subtle', style: { marginTop: '2px' } }, desc) : null),
      h('div', { class: 'list' }, rows));
  }

  function keyRow(state, p) {
    const saved = state.secrets[p.id];
    const input = h('input', {
      class: 'input', type: 'password', autocomplete: 'off', spellcheck: false, style: { width: '260px' },
      placeholder: saved ? `Saved (${saved.hint}) - paste to replace` : p.keyHint, value: drafts[p.id] || '',
      'aria-label': `${p.name} API key`, oninput: (e) => { drafts[p.id] = e.target.value; },
    });
    return DW.listRow({
      icon: 'key', title: p.name,
      desc: h('span', null, saved ? `Key saved${saved.persistent ? ', encrypted on this PC' : ' for this session only'}` : 'No key yet', p.keyUrl ? [' · ', h('a', { onclick: () => DW.api.openExternal(p.keyUrl) }, 'Get a key')] : null),
      control: h('div', { class: 'row' }, input,
        h('button', {
          class: 'btn sm primary', onclick: (e) => DW.run(async () => {
            // An empty box would delete the saved key; removing has its own button.
            if (!(drafts[p.id] || '').trim()) throw new Error('Paste your API key into the box first.');
            await DW.api.ai.setKey(p.id, drafts[p.id]);
            drafts[p.id] = '';
          }, { button: e.currentTarget, success: 'Key saved' }),
        }, 'Save'),
        saved ? h('button', { class: 'btn sm ghost danger', title: 'Remove key', onclick: (e) => DW.run(() => DW.api.ai.setKey(p.id, ''), { button: e.currentTarget, success: 'Key removed' }) }, DW.icon('trash')) : null),
    });
  }

  /** Names for the two ways a live wallpaper can be placed behind the icons. */
  const HOST_MODES = [
    { value: 'auto', label: 'Automatic' },
    { value: 'classic', label: 'Classic' },
    { value: 'modern', label: 'Windows 11 24H2+' },
  ];

  function troubleshooting(state) {
    const d = state.diagnostics || {};
    const build = d.windowsBuild ? `Windows build ${d.windowsBuild}${d.windowsBuild >= 26100 ? ' (24H2 or newer)' : ''}` : 'Not running on Windows';
    const used = { classic: 'classic method', modern: '24H2 method', 'preview-window': 'preview window' }[d.hostMode] || 'not started yet';
    return section('Troubleshooting', 'If a live wallpaper shows on top of your icons, stays black or does not appear, try these.',
      DW.listRow({ icon: 'info', title: 'Your system', desc: `${build} · Live wallpaper uses the ${used}` }),
      DW.listRow({
        icon: 'layers', title: 'How live wallpapers join the desktop',
        desc: 'Automatic picks the right one for your Windows. Change it only if live wallpapers look wrong.',
        control: DW.segmented(HOST_MODES, state.settings.live.hostMode || 'auto', (v) => liveOpt({ hostMode: v }, 'Live wallpaper restarted')),
      }),
      DW.listRow({
        icon: 'refresh', title: 'Restart live wallpaper', desc: 'Re-creates the live wallpaper windows on every monitor',
        control: h('button', { class: 'btn sm', disabled: !state.live.running && !state.live.item, onclick: (e) => DW.run(() => DW.api.live.restart(), { button: e.currentTarget, success: 'Live wallpaper restarted' }) }, 'Restart'),
      }),
      DW.listRow({
        icon: 'edit', title: 'Open the log', desc: 'Attach it when you report a problem on GitHub',
        control: h('button', { class: 'btn sm', onclick: () => DW.run(() => DW.api.openLog()) }, 'Open log'),
      }));
  }

  function liveOpt(patch, success) {
    return DW.run(() => DW.api.live.setOptions(patch), success ? { success } : {});
  }

  function render(state) {
    const s = state.settings;
    const upd = (sec, patch) => DW.run(() => DW.api.settings.update(sec, patch));
    const ai = s.ai;

    return h('div', null,
      h('div', { class: 'page-head' }, h('div', null, h('h1', null, 'Settings'), h('p', null, 'Make Driftwall work the way you like.'))),
      h('div', { class: 'stack' },
        section('General', null,
          DW.listRow({ icon: 'monitor', title: 'Start with Windows', desc: 'Brings your live wallpaper back after a restart', control: DW.toggle(s.general.launchAtLogin, (v) => upd('general', { launchAtLogin: v }), 'Start with Windows') }),
          DW.listRow({ icon: 'layers', title: 'Start hidden in the tray', desc: 'When starting with Windows, don\'t open the window', control: DW.toggle(s.general.startMinimized, (v) => upd('general', { startMinimized: v }), 'Start hidden') }),
          DW.listRow({ icon: 'x', title: 'Closing the window keeps Driftwall running', desc: 'Needed for live wallpapers and automation. Quit from the tray icon.', control: DW.toggle(s.general.closeToTray, (v) => upd('general', { closeToTray: v }), 'Close to tray') }),
          DW.listRow({ icon: 'refresh', title: 'Restore the live wallpaper on start', control: DW.toggle(s.general.restoreOnStart, (v) => upd('general', { restoreOnStart: v }), 'Restore on start') })),

        section('Appearance', null,
          DW.listRow({
            icon: 'palette', title: 'Theme',
            control: DW.segmented([{ value: 'system', label: 'System' }, { value: 'light', label: 'Light', icon: 'sun' }, { value: 'dark', label: 'Dark', icon: 'moon' }],
              s.appearance.theme, (v) => upd('appearance', { theme: v })),
          }),
          DW.listRow({
            icon: 'sparkles', title: 'Accent colour',
            control: h('div', { class: 'accent-swatches' }, ACCENTS.map((a) => h('button', {
              class: s.appearance.accent === a.id ? 'selected' : '', title: a.id, 'aria-label': `${a.id} accent`,
              style: { background: a.color, color: a.color }, onclick: () => upd('appearance', { accent: a.id }),
            }))),
          })),

        section('Live wallpapers', 'Lower settings use less power and keep games smooth.',
          DW.listRow({ icon: 'film', title: 'Scene smoothness', control: DW.segmented([15, 30, 60].map((v) => ({ value: v, label: `${v} fps` })), s.live.fps, (v) => liveOpt({ fps: v })) }),
          DW.listRow({ icon: 'maximize', title: 'Pause during full-screen apps', desc: 'Only the monitor with the game or video pauses', control: DW.toggle(s.live.pauseOnFullscreen, (v) => liveOpt({ pauseOnFullscreen: v }), 'Pause during full-screen apps') }),
          DW.listRow({ icon: 'layers', title: 'Also pause when an app is maximised', desc: 'Saves power when a window covers the wallpaper anyway', control: DW.toggle(s.live.pauseOnMaximized, (v) => liveOpt({ pauseOnMaximized: v }), 'Pause when an app is maximised') }),
          DW.listRow({ icon: 'battery', title: 'Pause on battery', control: DW.toggle(s.live.pauseOnBattery, (v) => liveOpt({ pauseOnBattery: v }), 'Pause on battery') }),
          DW.listRow({ icon: 'cursor', title: 'Move with the mouse', desc: 'Wallpapers shift gently as you move the mouse; scenes react too', control: DW.toggle(s.live.mouseEffects, (v) => liveOpt({ mouseEffects: v }), 'Move with the mouse') }),
          DW.listRow({ icon: 'globe', title: 'Let web wallpapers use the internet', desc: 'Off keeps .html wallpapers offline, so they can\'t track you or download things', control: DW.toggle(s.live.allowWebInternet, (v) => liveOpt({ allowWebInternet: v }), 'Let web wallpapers use the internet') })),

        section('AI keys', 'Bring your own key. Keys are encrypted with Windows (DPAPI), stay on this PC, and are never put in any project file.',
          ...state.providers.map((p) => keyRow(state, p)),
          DW.listRow({ icon: 'sparkles', title: 'OpenAI model', control: DW.select(['gpt-image-1', 'gpt-image-1-mini', 'dall-e-3'].map((m) => ({ value: m, label: m })), ai.openaiModel, (v) => upd('ai', { openaiModel: v })) }),
          DW.listRow({
            icon: 'sparkles', title: 'Gemini model', desc: 'Type a newer model name here when Google releases one',
            control: h('input', { class: 'input', style: { width: '260px' }, value: ai.geminiModel, onchange: (e) => upd('ai', { geminiModel: e.target.value.trim() || 'gemini-2.5-flash-image' }) }),
          }),
          DW.listRow({
            icon: 'globe', title: 'OpenAI-compatible service', desc: 'Base URL (ending in /v1) and model name',
            control: h('div', { class: 'row' },
              h('input', { class: 'input', style: { width: '220px' }, placeholder: 'https://example.com/v1', value: ai.compatibleBaseUrl, onchange: (e) => upd('ai', { compatibleBaseUrl: e.target.value.trim() }) }),
              h('input', { class: 'input', style: { width: '140px' }, placeholder: 'model', value: ai.compatibleModel, onchange: (e) => upd('ai', { compatibleModel: e.target.value.trim() }) })),
          }),
          DW.listRow({ icon: 'image', title: 'Image quality (OpenAI)', desc: 'Higher costs more per image', control: DW.segmented([{ value: 'low', label: 'Low' }, { value: 'medium', label: 'Medium' }, { value: 'high', label: 'High' }], ai.quality, (v) => upd('ai', { quality: v })) })),

        section('Your data', null,
          DW.listRow({ icon: 'folder', title: 'Open the Driftwall data folder', desc: 'Your library, settings and logs (%APPDATA%\\Driftwall)', control: h('button', { class: 'btn sm', onclick: () => DW.run(() => DW.api.openDataFolder()) }, 'Open') })),

        troubleshooting(state),

        h('div', { class: 'card card-pad' },
          h('div', { class: 'row', style: { gap: '16px', alignItems: 'flex-start' } },
            h('img', { class: 'about-mark', src: '../../assets/icon.png', alt: '' }),
            h('div', { class: 'stack', style: { gap: '8px', flex: 1 } },
              h('div', null, h('h2', null, 'Driftwall'), h('p', { class: 'muted' }, `Version ${state.version}`)),
              h('p', { class: 'legal' },
                'Copyright © 2026 William (William20100221). Released under the MIT License. ',
                'Driftwall is an independent project and is not affiliated with Microsoft, Valve, OpenAI or Google. ',
                'Windows is a trademark of Microsoft Corporation. AI images are made by the service you choose and are subject to its terms.'),
              h('div', { class: 'row' },
                h('button', { class: 'btn sm', onclick: () => DW.api.openExternal('https://github.com/William20100221/Wall-Paper-Engine') }, DW.icon('external'), 'Project on GitHub'),
                h('button', { class: 'btn sm ghost', onclick: () => DW.api.openExternal('https://github.com/William20100221/Wall-Paper-Engine/issues') }, 'Report a problem')))))));
  }

  DW.views = DW.views || {};
  DW.views.settings = { render };
})();
