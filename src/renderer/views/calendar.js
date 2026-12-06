/*
 * Driftwall - Windows personalization app
 * Copyright (c) 2026 William (William20100221). Licensed under the MIT License.
 *
 * views/calendar.js - Google Calendar on your desktop: the one-time setup,
 * signing in, a preview, its options (layout, event details...), what's coming
 * up (with each event's notes) and the calendars to show.
 */
(function () {
  'use strict';
  const DW = window.DW;
  const { h } = DW;
  const Cal = () => window.DriftwallCalendar;

  const LINKS = {
    project: 'https://console.cloud.google.com/projectcreate',
    api: 'https://console.cloud.google.com/apis/library/calendar-json.googleapis.com',
    branding: 'https://console.cloud.google.com/auth/overview',
    audience: 'https://console.cloud.google.com/auth/audience',
    clients: 'https://console.cloud.google.com/auth/clients',
    permissions: 'https://myaccount.google.com/connections',
    guide: 'https://github.com/William20100221/Wall-Paper-Engine/blob/main/docs/google-calendar.md',
  };
  const POSITIONS = [
    { value: 'top-left', label: 'Top left' }, { value: 'top-right', label: 'Top right' },
    { value: 'bottom-left', label: 'Bottom left' }, { value: 'bottom-right', label: 'Bottom right' },
  ];
  const draft = { clientId: '', clientSecret: '' };
  let showManual = false;

  const open = (url) => DW.run(() => DW.api.openExternal(url));
  const link = (label, url) => h('button', { class: 'btn sm', onclick: () => open(url) }, DW.icon('external'), label);
  const setOpt = (patch, success) => DW.run(() => DW.api.calendar.setOptions(patch), success ? { success } : {});

  function timeAgo(t) {
    if (!t) return 'not yet';
    const mins = Math.round((Date.now() - t) / 60000);
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins} min ago`;
    return new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  }

  function errorBanner(cal) {
    if (!cal.error) return null;
    return h('div', { class: 'banner error' }, DW.icon('alert'),
      h('span', { style: { flex: 1 } }, cal.error.message),
      cal.error.action ? h('button', { class: 'btn sm', onclick: () => open(cal.error.action.url) }, DW.icon('external'), cal.error.action.label) : null);
  }

  // ---- Step 1: the one-time Google Cloud setup ------------------------------------------

  function step(n, title, text, ...actions) {
    return h('div', { class: 'cal-step' },
      h('div', { class: 'cal-step-num' }, String(n)),
      h('div', { class: 'grow' }, h('div', { class: 'title' }, title), h('div', { class: 'desc' }, text),
        actions.length ? h('div', { class: 'row wrap', style: { marginTop: '8px' } }, actions) : null));
  }

  async function importFile(file) {
    if (!file) return;
    if (file.size > 64 * 1024) { DW.toast('That file is too big to be the Google client file.', 'error'); return; }
    const text = await file.text();
    await DW.run(() => DW.api.calendar.importClientText(text), { success: 'Google client added. Now sign in.' });
  }

  function clientDrop() {
    const zone = h('div', {
      class: 'dropzone cal-drop', role: 'button', tabindex: '0',
      onclick: () => DW.run(() => DW.api.calendar.importClientFile().then((r) => { if (r) DW.toast('Google client added. Now sign in.', 'success'); })),
      onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); zone.click(); } },
      ondragover: (e) => { e.preventDefault(); zone.classList.add('over'); },
      ondragleave: () => zone.classList.remove('over'),
      ondrop: (e) => { e.preventDefault(); zone.classList.remove('over'); importFile(e.dataTransfer?.files?.[0]); },
    }, DW.icon('upload'), h('div', null, h('strong', null, 'Drop the downloaded JSON file here'), h('div', { class: 'subtle' }, 'or click to choose it (it is called client_secret_....json)')));
    return zone;
  }

  function manualFields() {
    if (!showManual) {
      return h('button', { class: 'btn sm ghost', onclick: () => { showManual = true; DW.refresh(); } }, 'Paste the client ID and secret instead');
    }
    return h('div', { class: 'stack', style: { gap: '10px' } },
      h('div', { class: 'field' }, h('label', null, 'Client ID'),
        h('input', { class: 'input', spellcheck: false, autocomplete: 'off', placeholder: '1234567890-abc.apps.googleusercontent.com', value: draft.clientId, oninput: (e) => { draft.clientId = e.target.value; } })),
      h('div', { class: 'field' }, h('label', null, 'Client secret'),
        h('input', { class: 'input', type: 'password', spellcheck: false, autocomplete: 'off', placeholder: 'GOCSPX-...', value: draft.clientSecret, oninput: (e) => { draft.clientSecret = e.target.value; } })),
      h('div', { class: 'row' }, h('button', {
        class: 'btn primary', onclick: (e) => DW.run(async () => {
          await DW.api.calendar.saveClient({ clientId: draft.clientId, clientSecret: draft.clientSecret });
          draft.clientId = ''; draft.clientSecret = ''; showManual = false;
        }, { button: e.currentTarget, success: 'Google client added. Now sign in.' }),
      }, 'Save')));
  }

  function setupView(state) {
    return h('div', { class: 'stack' },
      h('div', { class: 'card card-pad cal-hero' },
        h('div', { class: 'cal-hero-art' }, DW.icon('calendar')),
        h('div', { class: 'grow' },
          h('h2', null, 'Your Google Calendar, on your desktop'),
          h('p', { class: 'muted' }, 'Driftwall shows your next events in a corner of your wallpaper and keeps them up to date. It only asks to see your calendars, so it can never add, change or delete anything.'),
          h('p', { class: 'subtle', style: { marginTop: '6px' } }, 'Google asks every app that reads calendars to have its own sign-in "client". Making one for Driftwall is free and takes about 5 minutes, once.'))),
      h('div', { class: 'card' },
        h('div', { class: 'card-pad', style: { paddingBottom: '4px' } }, h('h2', null, 'One-time setup'),
          h('p', { class: 'subtle', style: { marginTop: '2px' } }, 'Sign in to Google Cloud with the same Google account as your calendar.')),
        h('div', { class: 'cal-steps' },
          step(1, 'Create a project', 'Give it any name, for example "Driftwall", and click Create.', link('Create a project', LINKS.project)),
          step(2, 'Turn on the Google Calendar API', 'Make sure your new project is selected at the top, then click Enable.', link('Open the Calendar API', LINKS.api)),
          step(3, 'Set up the sign-in screen', 'Click Get started. App name: Driftwall. Support and contact email: your Gmail. Audience: External. Then open Audience and, under Test users, add your own Gmail address.',
            link('Open Google Auth Platform', LINKS.branding), link('Audience and test users', LINKS.audience)),
          step(4, 'Create a client for Driftwall', 'Open Clients, click Create client, choose Application type "Desktop app", and click Create. Then click Download JSON (Google shows the secret only once).', link('Open Clients', LINKS.clients)),
          step(5, 'Give the file to Driftwall', 'Driftwall keeps the client secret encrypted on this PC.'),
          h('div', { class: 'cal-step-body' }, clientDrop(), h('div', { style: { marginTop: '10px' } }, manualFields())))),
      h('p', { class: 'subtle' }, 'Stuck? ', h('a', { onclick: () => open(LINKS.guide) }, 'Read the full setup guide'), ', which also explains each error Google can show.'),
      state.calendar.canPersist ? null : h('div', { class: 'banner' }, DW.icon('info'), h('span', null, 'Windows encryption is not available, so Driftwall will forget your sign-in when it closes.')));
  }

  // ---- Step 2: signing in --------------------------------------------------------------

  function signIn(button) {
    // Errors are shown here, except a cancel the user chose themselves.
    return DW.api.calendar.signIn()
      .then(() => DW.toast('Signed in. Your calendar is on your desktop.', 'success'))
      .catch((err) => { if (!/cancelled/i.test(err.message)) DW.toast(err.message, 'error'); })
      .finally(() => { if (button && button.isConnected) button.disabled = false; });
  }

  function signInView(state) {
    const cal = state.calendar;
    if (cal.signingIn) {
      return h('div', { class: 'card card-pad cal-hero' },
        h('div', { class: 'cal-hero-art' }, h('span', { class: 'spinner' })),
        h('div', { class: 'grow' },
          h('h2', null, 'Finish signing in in your web browser'),
          h('p', { class: 'muted' }, 'Choose your Google account and allow Driftwall to see your calendars. If Google says it hasn\'t verified the app, click Continue: the app is your own.'),
          h('p', { class: 'subtle', style: { marginTop: '6px' } }, 'If Google shows an error page instead (like "Access blocked"), check steps 3 and 4 of the setup, then try again.'),
          h('div', { class: 'row', style: { marginTop: '14px' } },
            h('button', { class: 'btn', onclick: () => DW.api.calendar.cancelSignIn() }, 'Cancel'))));
    }
    return h('div', { class: 'stack' },
      cal.needsSignIn ? h('div', { class: 'banner' }, DW.icon('info'),
        h('span', { style: { flex: 1 } }, `Google signed ${cal.account || 'you'} out. While your Google Cloud app is in "Testing", Google does this every 7 days. Sign in again below.`),
        h('button', { class: 'btn sm', onclick: () => open(`${LINKS.guide}#stay-signed-in`) }, DW.icon('external'), 'How to stay signed in')) : null,
      errorBanner(cal),
      h('div', { class: 'card card-pad cal-hero' },
        h('div', { class: 'cal-hero-art' }, DW.icon('calendar')),
        h('div', { class: 'grow' },
          h('h2', null, 'Sign in with Google'),
          h('p', { class: 'muted' }, 'Your web browser opens Google\'s sign-in page. Driftwall asks only to see your calendars (read-only).'),
          h('div', { class: 'row wrap', style: { marginTop: '14px' } },
            h('button', { class: 'btn primary lg', onclick: (e) => { e.currentTarget.disabled = true; signIn(e.currentTarget); } }, DW.icon('external'), 'Sign in with Google'),
            h('button', {
              class: 'btn ghost', onclick: async () => {
                if (await DW.confirm({ title: 'Use a different Google client?', message: 'Driftwall forgets the client ID and secret you added. You can add a new one in the setup steps.', confirmLabel: 'Remove client' })) {
                  DW.run(() => DW.api.calendar.removeClient());
                }
              },
            }, 'Change Google client')),
          h('p', { class: 'subtle', style: { marginTop: '10px' } }, `Client: ${cal.clientId}`))));
  }

  // ---- Step 3: connected ----------------------------------------------------------------

  function previewData(state) {
    const c = state.settings.calendar;
    const cal = state.calendar;
    return {
      layout: c.layout, weekMode: c.weekMode, iconRoom: c.iconRoom, iconRows: c.iconRows,
      position: c.position, size: c.size, daysAhead: c.daysAhead, prefs: cal.prefs,
      message: cal.lastSync ? '' : 'Loading your calendar...',
      insets: { bottom: 48 }, // a taskbar at the bottom, like most PCs
      details: c.showDetails === false || !c.showTitles ? 'off' : 'on',
      events: cal.events.map((e) => ({
        ...e, title: c.showTitles ? e.title : 'Busy', location: c.showTitles ? e.location : '', description: c.showTitles && c.showDetails !== false ? e.description : '',
      })),
    };
  }

  /** Faint squares where desktop icons usually are, so "Leave room for icons" makes sense. */
  function iconGhosts(c) {
    if (c.iconRoom !== 'top' && c.iconRoom !== 'left') return null;
    const n = Math.max(1, Math.min(4, Number(c.iconRows) || 2));
    const out = [];
    for (let a = 0; a < n; a++) {
      for (let b = 0; b < (c.iconRoom === 'top' ? 12 : 5); b++) {
        const x = c.iconRoom === 'top' ? 12 + b * 80 : 12 + a * 80;
        const y = c.iconRoom === 'top' ? 10 + a * 100 : 10 + b * 100;
        out.push(h('i', { class: 'cal-preview-icon', style: { left: `${x}px`, top: `${y}px` } }));
      }
    }
    return out;
  }

  /** A small picture of your desktop with the calendar where it will appear. */
  function preview(state) {
    const item = DW.currentItem();
    const c = state.settings.calendar;
    const screenEl = h('div', { class: 'cal-preview-screen' }, h('div', { class: 'cal-preview-taskbar' }));
    const card = h('div');
    screenEl.appendChild(card);
    const ghosts = iconGhosts(c);
    if (ghosts) screenEl.append(...ghosts);
    const box = h('div', { class: 'cal-preview' },
      h('div', { class: 'cal-preview-bg' }, item && item.kind !== 'web' ? DW.media(item, {}) : null), screenEl);
    // The "screen" is 1280 px wide and scaled down to fit the box.
    const fit = () => { if (box.clientWidth) screenEl.style.transform = `scale(${box.clientWidth / 1280})`; };
    new ResizeObserver(fit).observe(box);
    requestAnimationFrame(() => {
      fit();
      // Drawn once on screen, so the bar can measure how much fits.
      try { Cal().renderCard(card, previewData(state)); } catch { /* preview only */ }
    });
    return box;
  }

  function accountCard(state) {
    const cal = state.calendar;
    const letter = (cal.account || '?').trim().charAt(0).toUpperCase();
    return h('div', { class: 'card card-pad' },
      h('div', { class: 'row', style: { gap: '14px' } },
        h('div', { class: 'cal-avatar' }, letter),
        h('div', { class: 'grow', style: { minWidth: 0 } },
          h('div', { class: 'title', style: { fontWeight: 600 } }, cal.account || 'Google account'),
          h('div', { class: 'subtle' }, cal.syncing ? 'Updating...' : `Updated ${timeAgo(cal.lastSync)} · refreshes every 5 minutes`)),
        h('button', { class: 'btn sm', disabled: cal.syncing, onclick: (e) => DW.run(() => DW.api.calendar.refresh(), { button: e.currentTarget }) }, DW.icon('refresh'), 'Refresh'),
        h('button', {
          class: 'btn sm ghost', onclick: async () => {
            if (await DW.confirm({ title: 'Sign out of Google?', message: 'The calendar disappears from your desktop and Driftwall asks Google to remove its access.', confirmLabel: 'Sign out' })) {
              DW.run(() => DW.api.calendar.signOut(), { success: 'Signed out' });
            }
          },
        }, 'Sign out')));
  }

  function optionsCard(state) {
    const c = state.settings.calendar;
    const many = (state.displays || []).length > 1;
    const week = c.layout !== 'agenda';
    const room = ['none', 'top', 'left'].includes(c.iconRoom) ? c.iconRoom : 'top';
    return h('div', { class: 'card' },
      h('div', { class: 'card-pad', style: { paddingBottom: '6px' } }, h('h2', null, 'On your desktop')),
      h('div', { class: 'list' },
        DW.listRow({ icon: 'calendar', title: 'Show the calendar on the desktop', control: DW.toggle(c.showOnDesktop, (v) => setOpt({ showOnDesktop: v }), 'Show the calendar on the desktop') }),
        DW.listRow({
          icon: 'grid', title: 'Layout', desc: week ? 'A week view over the whole wallpaper, like Google Calendar' : 'A small bar in a corner with what\'s next',
          control: DW.segmented([{ value: 'week', label: 'Week' }, { value: 'agenda', label: 'Bar' }], week ? 'week' : 'agenda', (v) => setOpt({ layout: v })),
        }),
        week
          ? DW.listRow({ icon: 'clock', title: 'Days shown', control: DW.select([{ value: 'week', label: 'This week' }, { value: 'rolling', label: 'Today + 6 days' }], c.weekMode === 'rolling' ? 'rolling' : 'week', (v) => setOpt({ weekMode: v })) })
          : DW.listRow({ icon: 'maximize', title: 'Corner', control: DW.select(POSITIONS, c.position, (v) => setOpt({ position: v })) }),
        week ? null : DW.listRow({ icon: 'clock', title: 'Show events for', control: DW.select([1, 3, 7, 14].map((d) => ({ value: String(d), label: d === 1 ? 'Today' : `${d} days` })), String(c.daysAhead), (v) => setOpt({ daysAhead: Number(v) })) }),
        DW.listRow({
          icon: 'layers', title: 'Leave room for desktop icons', desc: 'Your icons stay on top of the wallpaper, so the calendar starts after them',
          control: DW.segmented([{ value: 'none', label: 'None' }, { value: 'top', label: 'Top' }, { value: 'left', label: 'Left' }], room, (v) => setOpt({ iconRoom: v })),
        }),
        room === 'none' ? null : DW.listRow({
          icon: 'image', title: room === 'top' ? 'Rows of icons' : 'Columns of icons',
          control: DW.select([1, 2, 3, 4].map((n) => ({ value: String(n), label: String(n) })), String(c.iconRows || 2), (v) => setOpt({ iconRows: Number(v) })),
        }),
        many ? DW.listRow({ icon: 'monitor', title: 'Monitors', control: DW.segmented([{ value: 'primary', label: 'Main' }, { value: 'all', label: 'All' }], c.displays, (v) => setOpt({ displays: v })) }) : null,
        DW.listRow({ icon: 'resize', title: 'Text size', control: DW.segmented([{ value: 'small', label: 'S' }, { value: 'medium', label: 'M' }, { value: 'large', label: 'L' }], c.size, (v) => setOpt({ size: v })) }),
        DW.listRow({ icon: 'eye', title: 'Show event names', desc: 'Off shows "Busy" instead, handy when sharing your screen', control: DW.toggle(c.showTitles, (v) => setOpt({ showTitles: v }), 'Show event names') }),
        DW.listRow({
          icon: 'edit', title: 'Show event details',
          desc: !c.showTitles ? 'Hidden while event names are off'
            : week ? 'The notes of what\'s on now and next, in a panel beside the week' : 'The notes of what\'s on now and next, under those events',
          control: DW.toggle(c.showDetails !== false, (v) => setOpt({ showDetails: v }), 'Show event details'),
        })));
  }

  const isPrimary = (cal, id) => cal.calendars.some((c) => c.primary && c.id === id);

  /**
   * An event's notes in the app: the first lines, all of them after a click.
   * Unlike on the wallpaper, web addresses here are real links.
   */
  function notesView(text) {
    const box = h('div', { class: 'cal-notes', title: 'Click to show all the notes' });
    for (const line of String(text).split('\n')) {
      const row = h('div', { class: line.trim() ? '' : 'cal-notes-gap' });
      let last = 0;
      for (const m of line.matchAll(/https:\/\/[^\s<>()"']+[^\s<>()"'.,;:!?]/g)) {
        if (m.index > last) row.append(line.slice(last, m.index));
        const url = m[0];
        row.append(h('a', { href: '#', title: url, onclick: (ev) => { ev.preventDefault(); ev.stopPropagation(); open(url); } }, Cal().shortUrl(url)));
        last = m.index + url.length;
      }
      if (last < line.length) row.append(line.slice(last));
      box.append(row);
    }
    box.addEventListener('click', () => box.classList.toggle('open'));
    return box;
  }

  function agendaCard(state) {
    const cal = state.calendar;
    const now = Date.now();
    const f = Cal() ? Cal().formats(cal.prefs || {}) : null;
    const groups = Cal() ? Cal().groupEvents(cal.events, now, 40, f) : [];
    const body = groups.length
      ? groups.map((g) => h('div', { class: 'cal-agenda-group' },
        h('div', { class: 'cal-agenda-label' }, g.label),
        g.events.map((e) => h('div', { class: `cal-agenda-row ${!e.allDay && e.start <= now && now < e.end ? 'now' : ''}` },
          h('i', { style: { background: /^#[0-9a-f]{6}$/i.test(e.color) ? e.color : 'var(--accent)' } }),
          h('div', { class: 'grow', style: { minWidth: 0 } },
            h('div', { class: 'cal-agenda-title' }, e.title),
            h('div', { class: 'subtle' }, Cal().metaFor(e, now, f), cal.calendars.length > 1 && !isPrimary(cal, e.calendarId) ? ` · ${e.calendarName}` : ''),
            e.description ? notesView(e.description) : null),
          e.link ? h('button', { class: 'btn sm ghost icon cal-agenda-open', title: 'Open in Google Calendar', 'aria-label': 'Open in Google Calendar', onclick: () => open(e.link) }, DW.icon('external')) : null))))
      : h('div', { class: 'empty', style: { padding: '28px 12px' } }, h('p', null, cal.lastSync ? 'Nothing coming up in the calendars you picked.' : 'Loading your calendar...'));
    return h('div', { class: 'card' },
      h('div', { class: 'card-pad', style: { paddingBottom: '6px' } }, h('h2', null, 'Coming up')),
      h('div', { class: 'cal-agenda' }, body));
  }

  function calendarsCard(state) {
    const cal = state.calendar;
    return h('div', { class: 'card' },
      h('div', { class: 'card-pad', style: { paddingBottom: '6px' } }, h('h2', null, 'Calendars'),
        h('p', { class: 'subtle', style: { marginTop: '2px' } }, 'Pick which calendars appear. New ones follow what you show in Google Calendar.')),
      h('div', { class: 'list' },
        cal.calendars.length ? cal.calendars.map((c) => h('label', { class: 'list-row cal-check' },
          h('input', { type: 'checkbox', checked: c.shown, onchange: (e) => setOpt({ choices: { [c.id]: e.target.checked } }) }),
          h('i', { class: 'cal-dot', style: { background: /^#[0-9a-f]{6}$/i.test(c.color) ? c.color : 'var(--accent)' } }),
          h('span', { class: 'grow' }, c.primary && c.name === c.id ? 'Your calendar' : c.name, c.primary ? h('span', { class: 'badge', style: { marginLeft: '8px' } }, 'Main') : null)))
          : h('div', { class: 'list-row subtle' }, cal.syncing ? 'Loading...' : 'No calendars yet. Press Refresh.')),
      cal.problems && cal.problems.length ? h('div', { class: 'card-pad subtle', style: { paddingTop: '6px' } }, cal.problems.join(' ')) : null);
  }

  function connectedView(state) {
    const cal = state.calendar;
    return h('div', { class: 'stack' },
      errorBanner(cal),
      accountCard(state),
      h('div', { class: 'grid-2' },
        h('div', { class: 'card card-pad' }, h('h2', { style: { marginBottom: '12px' } }, 'Preview'), preview(state),
          h('p', { class: 'subtle', style: { marginTop: '12px' } }, state.settings.calendar.showOnDesktop
            ? 'The calendar is part of your wallpaper: behind your apps and desktop icons, so it can\'t be clicked. It updates by itself, also over live wallpapers. To open an event, use Open Google Calendar in the tray menu.'
            : 'The calendar is hidden from your desktop right now.')),
        optionsCard(state)),
      h('div', { class: 'grid-2' }, agendaCard(state), calendarsCard(state)));
  }

  function render(state) {
    const cal = state.calendar;
    const view = !cal.configured ? setupView(state) : !cal.connected ? signInView(state) : connectedView(state);
    return h('div', null,
      h('div', { class: 'page-head' }, h('div', null, h('h1', null, 'Calendar'), h('p', null, 'See what\'s coming up from Google Calendar, right on your wallpaper.'))),
      view);
  }

  DW.views = DW.views || {};
  DW.views.calendar = { render };
})();
