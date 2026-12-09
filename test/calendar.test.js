/* Driftwall - Copyright (c) 2026 William (William20100221). MIT License. */
'use strict';
// Tests for the Google Calendar feature: sign-in, reading events, the
// service that keeps them up to date, the desktop plan and the card.
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const auth = require('../src/main/calendar/google-auth');
const gcal = require('../src/main/calendar/google-calendar');
const { CalendarService } = require('../src/main/calendar/service');
const { SecretStore } = require('../src/main/secrets');
const { buildLivePlan } = require('../src/main/plan');
const card = require('../src/live/calendar.js');

const CLIENT_ID = '1234-abc.apps.googleusercontent.com';
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'driftwall-cal-'));
const fakeSafeStorage = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from(`enc:${s}`),
  decryptString: (b) => b.toString().slice(4),
};
const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

// ---- Sign-in ---------------------------------------------------------------------------

test('auth: PKCE challenge is the SHA-256 of the verifier', () => {
  const { verifier, challenge } = auth.createPkce();
  assert.ok(verifier.length >= 43 && verifier.length <= 128);
  assert.equal(challenge, b64url(crypto.createHash('sha256').update(verifier).digest()));
});

test('auth: the sign-in link asks for read-only calendar access only', () => {
  const url = new URL(auth.buildAuthUrl({ clientId: CLIENT_ID, redirectUri: 'http://127.0.0.1:5000', challenge: 'c', state: 's' }));
  assert.equal(url.origin + url.pathname, auth.AUTH_URL);
  assert.equal(url.searchParams.get('scope'), 'https://www.googleapis.com/auth/calendar.readonly');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('access_type'), 'offline');
  assert.equal(url.searchParams.get('redirect_uri'), 'http://127.0.0.1:5000');
  assert.equal(url.searchParams.get('state'), 's');
});

test('auth: reads the client file Google lets you download', () => {
  const file = JSON.stringify({ installed: { client_id: CLIENT_ID, client_secret: 'GOCSPX-x', redirect_uris: ['http://localhost'] } });
  assert.deepEqual(auth.parseClientJson(file), { clientId: CLIENT_ID, clientSecret: 'GOCSPX-x' });
  assert.throws(() => auth.parseClientJson(JSON.stringify({ web: { client_id: CLIENT_ID, client_secret: 'x' } })), /Desktop app/);
  assert.throws(() => auth.parseClientJson('not json'), /JSON file/);
  assert.throws(() => auth.parseClientJson(JSON.stringify({ installed: { client_id: CLIENT_ID } })), /no client secret/);
});

/** Plays the browser: opens Google's link and "signs in", sending the browser back to Driftwall. */
function fakeBrowser({ answer = (params) => `?code=the-code&state=${params.get('state')}`, before } = {}) {
  const seen = {};
  const openExternal = async (link) => {
    const params = new URL(link).searchParams;
    seen.params = params;
    const redirect = params.get('redirect_uri');
    seen.done = new Promise((resolve) => setTimeout(async () => {
      if (before) seen.before = await fetch(`${redirect}${before}`).then((r) => r.status);
      const res = await fetch(`${redirect}/${answer(params)}`);
      seen.page = await res.text();
      resolve();
    }, 10));
  };
  return { openExternal, seen };
}

test('auth: signs in through the browser and the loopback server (PKCE + state)', async () => {
  const browser = fakeBrowser({ before: '/favicon.ico' });
  let tokenRequest;
  const fetchImpl = async (url, init) => {
    tokenRequest = { url, body: new URLSearchParams(init.body) };
    return json(200, { access_token: 'at', refresh_token: 'rt', expires_in: 3599, scope: auth.CALENDAR_SCOPE, token_type: 'Bearer' });
  };
  const tokens = await auth.signIn({ clientId: CLIENT_ID, clientSecret: 'sec', openExternal: browser.openExternal, fetchImpl, now: () => 1000 });
  assert.deepEqual(tokens, { accessToken: 'at', refreshToken: 'rt', expiresAt: 1000 + 3599 * 1000, scope: auth.CALENDAR_SCOPE });
  await browser.seen.done;
  assert.equal(browser.seen.before, 404, 'other requests to the loopback server are ignored');
  assert.match(browser.seen.page, /signed in/);
  assert.equal(tokenRequest.url, auth.TOKEN_URL);
  const b = tokenRequest.body;
  assert.equal(b.get('code'), 'the-code');
  assert.equal(b.get('client_secret'), 'sec');
  assert.equal(b.get('redirect_uri'), browser.seen.params.get('redirect_uri'));
  assert.match(b.get('redirect_uri'), /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.equal(b64url(crypto.createHash('sha256').update(b.get('code_verifier')).digest()), browser.seen.params.get('code_challenge'));
});

test('auth: an answer with the wrong state is ignored', async () => {
  const browser = fakeBrowser({ before: '/?code=evil&state=wrong' });
  let code;
  const fetchImpl = async (_url, init) => { code = new URLSearchParams(init.body).get('code'); return json(200, { access_token: 'at', refresh_token: 'rt', scope: auth.CALENDAR_SCOPE }); };
  await auth.signIn({ clientId: CLIENT_ID, clientSecret: 'sec', openExternal: browser.openExternal, fetchImpl });
  assert.equal(browser.seen.before, 404);
  assert.equal(code, 'the-code');
});

test('auth: cancelling in the browser, or in Driftwall, stops waiting', async () => {
  const browser = fakeBrowser({ answer: (p) => `?error=access_denied&state=${p.get('state')}` });
  await assert.rejects(auth.signIn({ clientId: CLIENT_ID, clientSecret: 'sec', openExternal: browser.openExternal, fetchImpl: async () => assert.fail('no token request') }), (e) => e.code === 'cancelled');

  const ctrl = new AbortController();
  const p = auth.signIn({ clientId: CLIENT_ID, clientSecret: 'sec', openExternal: () => setTimeout(() => ctrl.abort(), 10), fetchImpl: async () => assert.fail('no token request'), signal: ctrl.signal });
  await assert.rejects(p, (e) => e.code === 'cancelled');
});

test('auth: unticking the calendar permission is explained', async () => {
  const browser = fakeBrowser();
  const fetchImpl = async (url) => (url === auth.TOKEN_URL
    ? json(200, { access_token: 'at', refresh_token: 'rt', scope: 'openid' })
    : json(200, {}));
  await assert.rejects(auth.signIn({ clientId: CLIENT_ID, clientSecret: 'sec', openExternal: browser.openExternal, fetchImpl }), /permission to see your calendar/);
});

test('auth: a wrong client secret and an ended sign-in give clear errors', async () => {
  const bad = async () => json(401, { error: 'invalid_client' });
  await assert.rejects(auth.refreshAccessToken({ clientId: CLIENT_ID, clientSecret: 'x', refreshToken: 'r', fetchImpl: bad }), /client ID or secret/);
  const expired = async () => json(400, { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' });
  await assert.rejects(auth.refreshAccessToken({ clientId: CLIENT_ID, clientSecret: 'x', refreshToken: 'r', fetchImpl: expired }), (e) => e.code === 'invalid_grant');
});

// ---- Reading events --------------------------------------------------------------------------

const CAL = { id: 'me@example.com', name: 'Me', color: '#123456' };

test('events: all-day, timed, colours; cancelled, declined and working-location are left out', () => {
  const allDay = gcal.normalizeEvent({ id: 'a', summary: 'Holiday', start: { date: '2026-12-24' }, end: { date: '2026-12-26' } }, CAL);
  assert.equal(allDay.allDay, true);
  assert.equal(allDay.start, new Date(2026, 11, 24).getTime());
  assert.equal(allDay.end, new Date(2026, 11, 26).getTime());
  assert.equal(allDay.color, '#123456');
  const timed = gcal.normalizeEvent({ id: 't', start: { dateTime: '2026-12-01T10:00:00Z' }, end: { dateTime: '2026-12-01T11:00:00Z' }, colorId: '11' }, CAL);
  assert.equal(timed.start, Date.parse('2026-12-01T10:00:00Z'));
  assert.equal(timed.title, '(No title)');
  assert.equal(timed.color, '#d50000');
  assert.equal(gcal.normalizeEvent({ status: 'cancelled', start: { date: '2026-12-01' } }, CAL), null);
  assert.equal(gcal.normalizeEvent({ eventType: 'workingLocation', start: { date: '2026-12-01' } }, CAL), null);
  assert.equal(gcal.normalizeEvent({ start: { dateTime: '2026-12-01T10:00:00Z' }, end: { dateTime: '2026-12-01T11:00:00Z' }, attendees: [{ self: true, responseStatus: 'declined' }] }, CAL), null);
  assert.equal(gcal.normalizeEvent({ start: { dateTime: '2026-12-01T10:00:00Z' }, end: { dateTime: '2026-12-01T11:00:00Z' }, attendees: [{ self: true, responseStatus: 'tentative' }] }, CAL).tentative, true);
});

/** A tiny fake of the Google Calendar API. */
function fakeGoogle({ calendars, events, failCalendar, status, prefs } = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push(url);
    if (status) return json(status.code, status.body);
    if (url === auth.TOKEN_URL) {
      const body = new URLSearchParams(init.body);
      if (body.get('refresh_token') === 'expired') return json(400, { error: 'invalid_grant' });
      return json(200, { access_token: `at-${calls.length}`, expires_in: 3600 });
    }
    if (url.startsWith(auth.TOKEN_URL.replace('/token', '/revoke'))) return json(200, {});
    const u = new URL(url);
    if (u.pathname.endsWith('/users/me/calendarList')) return json(200, { items: calendars });
    if (u.pathname.endsWith('/users/me/settings')) return prefs ? json(200, { items: prefs }) : json(404, { error: { message: 'Not Found' } });
    const m = /\/calendars\/([^/]+)\/events$/.exec(u.pathname);
    if (m) {
      const id = decodeURIComponent(m[1]);
      if (id === failCalendar) return json(404, { error: { message: 'Not Found' } });
      return json(200, { items: events[id] || [] });
    }
    return json(404, {});
  };
  return { fetchImpl, calls };
}

const NOW = new Date(2026, 11, 1, 9, 30).getTime(); // 1 Dec 2026, 09:30 on this PC
const at = (h, m = 0, day = 1) => new Date(2026, 11, day, h, m).toISOString();
const CALENDARS = [
  { id: 'me@example.com', summary: 'me@example.com', primary: true, selected: true, backgroundColor: '#4285f4', accessRole: 'owner' },
  { id: 'family', summary: 'Family', selected: true, backgroundColor: '#0b8043' },
  { id: 'holidays', summary: 'Holidays', selected: false, backgroundColor: '#d50000' },
  { id: 'old', summary: 'Old shared', selected: true },
];
const EVENTS = {
  'me@example.com': [
    { id: '1', iCalUID: 'x1', summary: 'Team sync', description: 'Agenda:<br><ul><li>Demo</li><li>Plan the <b>next</b> week</li></ul>', htmlLink: 'https://www.google.com/calendar/event?eid=abc', start: { dateTime: at(9) }, end: { dateTime: at(10) } },
    { id: '2', iCalUID: 'dinner', summary: 'Dinner', start: { dateTime: at(19) }, end: { dateTime: at(21) } },
    { id: '3', iCalUID: 'x3', summary: 'Ended', start: { dateTime: at(7) }, end: { dateTime: at(8) } },
    { id: '7', iCalUID: 'x7', summary: 'Last week', start: { dateTime: new Date(2026, 10, 27, 9).toISOString() }, end: { dateTime: new Date(2026, 10, 27, 10).toISOString() } },
  ],
  family: [
    { id: '4', iCalUID: 'dinner', summary: 'Dinner', start: { dateTime: at(19) }, end: { dateTime: at(21) } },
    { id: '5', iCalUID: 'bday', summary: 'Birthday', start: { date: '2026-12-02' }, end: { date: '2026-12-03' } },
  ],
  holidays: [{ id: '6', summary: 'Holiday', start: { date: '2026-12-03' }, end: { date: '2026-12-04' } }],
};

test('agenda: merges calendars, follows Google\'s ticks, removes duplicates, keeps this week', async () => {
  const g = fakeGoogle({ calendars: CALENDARS, events: EVENTS, failCalendar: 'old' });
  const agenda = await gcal.fetchAgenda({ accessToken: 'at', choices: {}, daysAhead: 7, now: NOW, fetchImpl: g.fetchImpl });
  assert.deepEqual(agenda.calendars.map((c) => c.name), ['me@example.com', 'Family', 'Holidays', 'Old shared']);
  // "Ended" happened earlier this week, so the week view still shows it; last week's event is gone.
  assert.deepEqual(agenda.events.map((e) => e.title), ['Ended', 'Team sync', 'Dinner', 'Birthday']);
  assert.equal(agenda.problems.length, 1, 'one broken calendar does not stop the others');
  assert.match(agenda.problems[0], /Old shared/);
  // Google Calendar settings could not be read: weeks start on Sunday, the PC's time format is used.
  assert.deepEqual(agenda.prefs, { weekStart: 0, hour24: null, hideWeekends: false });
  const eventsUrl = new URL(g.calls.find((u) => u.includes('/calendars/me%40example.com/events')));
  assert.equal(eventsUrl.searchParams.get('singleEvents'), 'true');
  assert.equal(Date.parse(eventsUrl.searchParams.get('timeMin')), new Date(2026, 10, 29).getTime(), 'from Sunday, the start of this week');
  assert.equal(Date.parse(eventsUrl.searchParams.get('timeMax')), new Date(2026, 11, 8).getTime());

  // Ticking "Holidays" and unticking "Family" in Driftwall.
  const mine = await gcal.fetchAgenda({ accessToken: 'at', choices: { holidays: true, family: false }, daysAhead: 7, now: NOW, fetchImpl: g.fetchImpl });
  assert.deepEqual(mine.events.map((e) => e.title), ['Ended', 'Team sync', 'Dinner', 'Holiday']);
});

test('agenda: follows your Google Calendar settings (first day of the week, 24-hour time)', async () => {
  const prefs = [{ id: 'weekStart', value: '1' }, { id: 'format24HourTime', value: 'true' }, { id: 'hideWeekends', value: 'false' }, { id: 'timezone', value: 'Pacific/Auckland' }];
  const g = fakeGoogle({ calendars: CALENDARS, events: EVENTS, prefs });
  const agenda = await gcal.fetchAgenda({ accessToken: 'at', choices: {}, daysAhead: 3, now: NOW, fetchImpl: g.fetchImpl });
  assert.deepEqual(agenda.prefs, { weekStart: 1, hour24: true, hideWeekends: false });
  const eventsUrl = new URL(g.calls.find((u) => u.includes('/calendars/me%40example.com/events')));
  assert.equal(Date.parse(eventsUrl.searchParams.get('timeMin')), new Date(2026, 10, 30).getTime(), 'from Monday');
  assert.equal(Date.parse(eventsUrl.searchParams.get('timeMax')), new Date(2026, 11, 8).getTime(), 'always at least a week');
  assert.equal(gcal.startOfWeek(new Date(2026, 11, 5, 23).getTime(), 6), new Date(2026, 11, 5).getTime(), 'Saturday start');
});

test('agenda: "API not turned on" explains how to fix it', async () => {
  const g = fakeGoogle({ status: { code: 403, body: { error: { message: 'Calendar API has not been used', errors: [{ reason: 'accessNotConfigured' }] } } } });
  await assert.rejects(gcal.fetchAgenda({ accessToken: 'at', choices: {}, daysAhead: 7, now: NOW, fetchImpl: g.fetchImpl }), (e) => {
    assert.equal(e.code, 'api_disabled');
    assert.equal(e.action.url, gcal.ENABLE_API_URL);
    return true;
  });
});

// ---- The service -----------------------------------------------------------------------------

function service({ fetchImpl, settings: start = {} } = {}) {
  const dir = tmp();
  let settings = { clientId: '', account: '', showOnDesktop: true, position: 'top-right', displays: 'primary', daysAhead: 7, size: 'medium', showTitles: true, choices: {}, ...start };
  const store = new SecretStore(dir, fakeSafeStorage, 'calendar-secrets.json');
  let changes = 0;
  const s = new CalendarService({
    getSettings: () => settings,
    updateSettings: (patch) => { settings = { ...settings, ...patch }; },
    store,
    openExternal: async () => {},
    onChange: () => { changes++; },
    fetchImpl,
    now: () => NOW,
  });
  return { s, store, dir, get settings() { return settings; }, get changes() { return changes; } };
}

test('service: the client secret and sign-in are stored encrypted in their own file', () => {
  const { s, dir } = service();
  assert.throws(() => s.saveClient({ clientId: 'nope', clientSecret: 'x' }), /client ID/);
  assert.throws(() => s.saveClient({ clientId: CLIENT_ID, clientSecret: '' }), /secret/);
  s.saveClient({ clientId: CLIENT_ID, clientSecret: 'GOCSPX-secret' });
  assert.equal(s.isConfigured(), true);
  const raw = fs.readFileSync(path.join(dir, 'calendar-secrets.json'), 'utf8');
  assert.doesNotMatch(raw, /GOCSPX-secret/);
  assert.equal(fs.existsSync(path.join(dir, 'secrets.json')), false, 'AI keys file is untouched');
  // The page never gets the secret or tokens.
  assert.doesNotMatch(JSON.stringify(s.publicState()), /GOCSPX|refresh/);
});

test('service: syncs the agenda and remembers the account', async () => {
  const g = fakeGoogle({ calendars: CALENDARS, events: EVENTS });
  const t = service({ fetchImpl: g.fetchImpl, settings: { clientId: CLIENT_ID } });
  t.store.set('clientSecret', 'sec');
  t.store.set('refreshToken', 'rt');
  await t.s.sync();
  const st = t.s.publicState();
  assert.equal(st.connected, true);
  assert.equal(st.account, 'me@example.com');
  assert.deepEqual(st.events.map((e) => e.title), ['Ended', 'Team sync', 'Dinner', 'Birthday']);
  assert.equal(st.lastSync, NOW);
  assert.deepEqual(st.calendars.map((c) => c.shown), [true, true, false, true]);
  assert.equal(t.s.wantsOverlay(), true);
  // A second sync reuses the access token instead of asking Google for a new one.
  const tokenCalls = g.calls.filter((u) => u === auth.TOKEN_URL).length;
  await t.s.sync();
  assert.equal(g.calls.filter((u) => u === auth.TOKEN_URL).length, tokenCalls);
});

test('service: "Show event names" off means names never reach the wallpaper', async () => {
  const g = fakeGoogle({ calendars: CALENDARS, events: EVENTS });
  const t = service({ fetchImpl: g.fetchImpl, settings: { clientId: CLIENT_ID, showTitles: false } });
  t.store.set('clientSecret', 'sec');
  t.store.set('refreshToken', 'rt');
  await t.s.sync();
  const data = t.s.overlayData();
  assert.deepEqual(data.events.map((e) => e.title), ['Busy', 'Busy', 'Busy', 'Busy']);
  // The desktop gets the layout and the week settings too.
  assert.equal(data.layout, 'week');
  assert.equal(data.iconRoom, 'top');
  assert.deepEqual(data.prefs, { weekStart: 0, hour24: null, hideWeekends: false });
  assert.doesNotMatch(JSON.stringify(data), /Team sync|Dinner|Agenda|Demo/);
  assert.equal(data.details, 'off', 'no notes without names');
});

test('service: event notes reach the wallpaper as plain text, unless "Show event details" is off', async () => {
  const g = fakeGoogle({ calendars: CALENDARS, events: EVENTS });
  const t = service({ fetchImpl: g.fetchImpl, settings: { clientId: CLIENT_ID } });
  t.store.set('clientSecret', 'sec');
  t.store.set('refreshToken', 'rt');
  await t.s.sync();
  const sync = t.s.publicState().events.find((e) => e.title === 'Team sync');
  assert.equal(sync.description, 'Agenda:\n• Demo\n• Plan the next week');
  assert.equal(sync.link, 'https://www.google.com/calendar/event?eid=abc', 'the app can open the event in Google Calendar');
  const eventsUrl = new URL(g.calls.find((u) => u.includes('/events')));
  assert.match(eventsUrl.searchParams.get('fields'), /description/);
  let data = t.s.overlayData();
  assert.equal(data.details, 'on');
  assert.equal(data.events.find((e) => e.title === 'Team sync').description, 'Agenda:\n• Demo\n• Plan the next week');
  assert.equal(data.events.find((e) => e.title === 'Team sync').link, undefined, 'links never go to the wallpaper');
  t.s.updateSettings({ showDetails: false });
  data = t.s.overlayData();
  assert.equal(data.details, 'off');
  assert.ok(data.events.every((e) => e.description === ''));
  assert.match(data.events.map((e) => e.title).join(), /Team sync/, 'names stay');
});

test('notes: Google\'s HTML becomes safe plain text', () => {
  const text = gcal.descriptionToText('Read this:<br><a href="https://example.org/guide.html" target="_blank">https://example.org/guide.html</a>'
    + '<br>&bull; 20 min: Tensors &amp; shapes<br><br><br><a href="https://x.org/a">the guide</a> <a href="javascript:alert(1)">bad</a>'
    + '<script>alert(1)</script><img src=x onerror=alert(1)>&lt;b&gt; &#128512; &#xD800;');
  assert.equal(text, 'Read this:\nhttps://example.org/guide.html\n• 20 min: Tensors & shapes\n\nthe guide (https://x.org/a) bad<b> 😀');
  assert.equal(gcal.descriptionToText('plain\r\n\r\n\r\n  text  \n- a'), 'plain\n\ntext\n- a');
  assert.equal(gcal.descriptionToText(''), '');
  assert.equal(gcal.descriptionToText('x'.repeat(5000)).length, 2000);
  assert.equal(gcal.normalizeEvent({ id: 'l', start: { date: '2026-12-01' }, htmlLink: 'https://evil.example/calendar/event?x' }, { id: 'c', name: 'C', color: '#123456' }).link, '');
});

test('service: when Google ends the sign-in, the desktop says so and the app asks to sign in again', async () => {
  const g = fakeGoogle({ calendars: CALENDARS, events: EVENTS });
  const t = service({ fetchImpl: g.fetchImpl, settings: { clientId: CLIENT_ID, account: 'me@example.com' } });
  t.store.set('clientSecret', 'sec');
  t.store.set('refreshToken', 'expired');
  await t.s.sync();
  const st = t.s.publicState();
  assert.equal(st.connected, false);
  assert.equal(st.needsSignIn, true);
  assert.equal(st.error, null, 'the app explains it with needsSignIn instead of an error');
  assert.equal(t.store.get('refreshToken'), '');
  assert.equal(t.s.wantsOverlay(), true);
  assert.match(t.s.overlayData().message, /sign in/);
  assert.deepEqual(t.s.overlayData().events, []);
});

test('service: offline keeps the events it has', async () => {
  let offline = false;
  const g = fakeGoogle({ calendars: CALENDARS, events: EVENTS });
  const fetchImpl = async (...a) => { if (offline) throw new Error('getaddrinfo ENOTFOUND'); return g.fetchImpl(...a); };
  const t = service({ fetchImpl, settings: { clientId: CLIENT_ID } });
  t.store.set('clientSecret', 'sec');
  t.store.set('refreshToken', 'rt');
  await t.s.sync();
  offline = true;
  await t.s.sync();
  const st = t.s.publicState();
  assert.equal(st.connected, true);
  assert.equal(st.events.length, 4);
  assert.match(st.error.message, /internet/);
});

test('service: signing out forgets the sign-in and asks Google to revoke it', async () => {
  const g = fakeGoogle({ calendars: CALENDARS, events: EVENTS });
  const t = service({ fetchImpl: g.fetchImpl, settings: { clientId: CLIENT_ID } });
  t.store.set('clientSecret', 'sec');
  t.store.set('refreshToken', 'rt');
  await t.s.sync();
  await t.s.signOut();
  assert.equal(t.s.isConnected(), false);
  assert.equal(t.s.needsSignIn(), false);
  assert.equal(t.s.wantsOverlay(), false);
  assert.ok(g.calls.some((u) => u.includes('/revoke')));
  assert.equal(t.s.isConfigured(), true, 'the client stays, so signing in again is one click');
});

test('service: sign-in through the browser stores the refresh token and loads events', async () => {
  const g = fakeGoogle({ calendars: CALENDARS, events: EVENTS });
  const fetchImpl = async (url, init) => (url === auth.TOKEN_URL && new URLSearchParams(init.body).get('grant_type') === 'authorization_code'
    ? json(200, { access_token: 'at', refresh_token: 'new-rt', expires_in: 3600, scope: auth.CALENDAR_SCOPE })
    : g.fetchImpl(url, init));
  const t = service({ fetchImpl, settings: { clientId: CLIENT_ID } });
  t.store.set('clientSecret', 'sec');
  t.s.openExternal = fakeBrowser().openExternal;
  await t.s.signIn();
  t.s.stop();
  assert.equal(t.store.get('refreshToken'), 'new-rt');
  assert.equal(t.s.publicState().events.length, 4);
  assert.equal(t.s.publicState().signingIn, false);
});

// ---- Which monitors get a window -------------------------------------------------------------

test('plan: the calendar adds a window over still pictures; live wallpapers are unchanged', () => {
  const still = { id: 'pic', kind: 'image', url: 'file:///pic.jpg' };
  const video = { id: 'vid', kind: 'video', url: 'file:///v.mp4' };
  const screens = [
    { displayId: 1, item: still, live: false },
    { displayId: 2, item: video, live: true },
    { displayId: 3, item: null, live: false },
    { displayId: 4, item: null, live: false },
  ];
  const windowsWallpaper = (id) => (id === 3 ? { file: 'C:\\w.jpg', url: 'file:///C:/w.jpg', mtimeMs: 5 } : null);
  const none = buildLivePlan({ screens, defaultItem: null, overlay: new Set(), staticFit: 'fit', windowsWallpaper });
  assert.deepEqual([...none.byDisplay.keys()], [2]);
  const plan = buildLivePlan({ screens, defaultItem: null, overlay: new Set([1, 2, 3, 4]), staticFit: 'fit', windowsWallpaper });
  assert.equal(plan.byDisplay.get(1).id, 'pic#still-contain');
  assert.equal(plan.byDisplay.get(1).still, true);
  assert.equal(plan.byDisplay.get(1).fit, 'contain');
  assert.equal(plan.byDisplay.get(2), video);
  assert.equal(plan.byDisplay.get(3).url, 'file:///C:/w.jpg');
  assert.equal(plan.byDisplay.get(4).kind, 'plain');
  assert.deepEqual([...plan.overlayDisplays].sort(), [1, 2, 3, 4]);
  // "Span": this monitor shows its own part of one big picture.
  const spanned = buildLivePlan({ screens, defaultItem: null, overlay: new Set([1]), staticFit: 'span', windowsWallpaper, spanFor: () => ({ left: -1920, top: 0, width: 3840, height: 1080 }) });
  assert.deepEqual(spanned.byDisplay.get(1).span, { left: -1920, top: 0, width: 3840, height: 1080 });
  assert.match(spanned.byDisplay.get(1).id, /span-/);
});

test('plan: a still picture is drawn the way Windows draws it (its fit and background colour)', () => {
  const screens = [{ displayId: 1, item: null, live: false }, { displayId: 2, item: null, live: false }];
  const windowsWallpaper = (id) => (id === 1 ? { file: 'C:\\table.png', url: 'file:///C:/table.png', mtimeMs: 7 } : null);
  // "Fit" in Windows Settings with a black background (what William uses).
  const plan = buildLivePlan({ screens, defaultItem: null, overlay: new Set([1, 2]), staticFit: 'fit', background: '#000000', windowsWallpaper });
  const pic = plan.byDisplay.get(1);
  assert.equal(pic.fit, 'contain', 'not stretched to fill the screen');
  assert.equal(pic.bg, '#000000');
  assert.match(pic.id, /contain-#000000$/);
  // A solid colour background is shown as that colour, not a made-up gradient.
  assert.equal(plan.byDisplay.get(2).kind, 'plain');
  assert.equal(plan.byDisplay.get(2).bg, '#000000');
  // Changing the fit in Windows gives a new id, so the window is redrawn.
  const fill = buildLivePlan({ screens, defaultItem: null, overlay: new Set([1]), staticFit: 'fill', background: '#000000', windowsWallpaper });
  assert.notEqual(fill.byDisplay.get(1).id, pic.id);
  assert.equal(fill.byDisplay.get(1).fit, 'cover');
  const tile = buildLivePlan({ screens, defaultItem: null, overlay: new Set([1]), staticFit: 'tile', background: 'nonsense', windowsWallpaper });
  assert.equal(tile.byDisplay.get(1).fit, 'tile');
  assert.equal(tile.byDisplay.get(1).bg, undefined);
});

// ---- The card -----------------------------------------------------------------------------

test('card: Today / Tomorrow headings, events already going on are under Today', () => {
  const day = (d, h = 0, m = 0) => new Date(2026, 11, d, h, m).getTime();
  const events = [
    { title: 'Trip', allDay: true, start: day(0), end: day(3) }, // 30 Nov - 2 Dec
    { title: 'Standup', start: day(1, 9), end: day(1, 9, 45) },
    { title: 'Lunch', start: day(1, 12), end: day(1, 13) },
    { title: 'Dentist', start: day(2, 8), end: day(2, 9) },
    { title: 'Later', start: day(5, 8), end: day(5, 9) },
  ];
  const now = day(1, 9, 30);
  const groups = card.groupEvents(events, now);
  assert.deepEqual(groups.map((g) => g.label.length ? g.label : '?').slice(0, 2), ['Today', 'Tomorrow']);
  assert.deepEqual(groups[0].events.map((e) => e.title), ['Trip', 'Standup', 'Lunch']);
  assert.deepEqual(groups[1].events.map((e) => e.title), ['Dentist']);
  assert.equal(groups.length, 3);
  assert.match(card.metaFor(events[1], now), /^Now, until /);
  assert.match(card.metaFor({ start: day(1, 9, 55), end: day(1, 10, 30) }, now), /^In 25 min/);
  assert.match(card.metaFor(events[0], now), /^All day, until /);
  assert.deepEqual(card.groupEvents(events, now, 2)[0].events.map((e) => e.title), ['Trip', 'Standup']);
});

// A fetch that waits until `release()` is called before answering.
function gatedFetch(inner) {
  let open;
  const gate = new Promise((r) => { open = r; });
  return { fetchImpl: async (...args) => { await gate; return inner(...args); }, release: () => open() };
}

test('service: signing out while a download is running does not bring the calendar back', async () => {
  const g = fakeGoogle({ calendars: CALENDARS, events: EVENTS });
  const gate = gatedFetch(g.fetchImpl);
  const t = service({ fetchImpl: gate.fetchImpl, settings: { clientId: CLIENT_ID } });
  t.store.set('clientSecret', 'sec');
  t.store.set('refreshToken', 'rt');
  const running = t.s.sync();
  const out = t.s.signOut(); // forgets the sign-in at once, then tells Google
  gate.release();
  await Promise.all([running, out]);
  const st = t.s.publicState();
  assert.equal(st.connected, false);
  assert.equal(st.account, '', 'the account is not filled in again');
  assert.deepEqual(st.events, []);
  assert.deepEqual(st.calendars, []);
  assert.equal(st.lastSync, 0);
});

test('service: ticking a calendar while a download is running downloads again with the new choice', async () => {
  const g = fakeGoogle({ calendars: CALENDARS, events: EVENTS });
  const gate = gatedFetch(g.fetchImpl);
  const t = service({ fetchImpl: gate.fetchImpl, settings: { clientId: CLIENT_ID } });
  t.store.set('clientSecret', 'sec');
  t.store.set('refreshToken', 'rt');
  const running = t.s.sync();
  t.s.updateSettings({ choices: { holidays: true, family: false } });
  const changed = t.s.settingsChanged({ choices: {} });
  gate.release();
  await running;
  await changed;
  assert.deepEqual(t.s.publicState().events.map((e) => e.title), ['Ended', 'Team sync', 'Dinner', 'Holiday']);
});
