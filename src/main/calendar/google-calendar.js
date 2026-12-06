/*
 * Driftwall - Windows personalization app
 * Copyright (c) 2026 William (William20100221). Licensed under the MIT License.
 *
 * calendar/google-calendar.js - reads your calendars, this week's and upcoming
 * events, and a few of your Google Calendar settings (first day of the week,
 * 24-hour time) from the Google Calendar API (read-only).
 */
'use strict';

const API = 'https://www.googleapis.com/calendar/v3';
const REQUEST_TIMEOUT_MS = 30 * 1000;
const MAX_EVENTS = 300;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Google Calendar's own event colours (the "colorId" of an event). */
const EVENT_COLORS = {
  1: '#7986cb', 2: '#33b679', 3: '#8e24aa', 4: '#e67c73', 5: '#f6bf26', 6: '#f4511e',
  7: '#039be5', 8: '#616161', 9: '#3f51b5', 10: '#0b8043', 11: '#d50000',
};

const ENABLE_API_URL = 'https://console.cloud.google.com/apis/library/calendar-json.googleapis.com';

class CalendarApiError extends Error {
  /**
   * @param {string} message
   * @param {{status?: number, code?: string, action?: {label: string, url: string}}} [info]
   */
  constructor(message, info = {}) {
    super(message);
    this.name = 'CalendarApiError';
    this.status = info.status || 0;
    this.code = info.code || 'api';
    this.action = info.action || null;
  }
}

async function getJson(url, accessToken, fetchImpl) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
  let res;
  try {
    res = await fetchImpl(url, { headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' }, signal: ctrl.signal });
  } catch (err) {
    throw new CalendarApiError(`Could not reach Google Calendar. Check your internet connection. (${err.name === 'AbortError' ? 'timed out' : err.message})`, { code: 'network' });
  } finally {
    clearTimeout(t);
  }
  let body = {};
  try { body = await res.json(); } catch { /* not JSON */ }
  if (res.ok) return body;
  throw apiError(res.status, body);
}

/** Explains the errors people actually run into while setting this up. */
function apiError(status, body) {
  const err = (body && body.error) || {};
  const reasons = [
    ...(Array.isArray(err.errors) ? err.errors.map((e) => e && e.reason) : []),
    ...(Array.isArray(err.details) ? err.details.map((d) => d && d.reason) : []),
  ].filter(Boolean);
  if (status === 401) return new CalendarApiError('Google needs you to sign in again.', { status, code: 'unauthorized' });
  if (status === 403 && reasons.some((r) => /accessNotConfigured|SERVICE_DISABLED/.test(r))) {
    return new CalendarApiError('The Google Calendar API is not turned on in your Google Cloud project yet. Open the link, click Enable, wait a minute and press Refresh.', {
      status, code: 'api_disabled', action: { label: 'Turn on the Calendar API', url: ENABLE_API_URL },
    });
  }
  if (status === 403 && reasons.some((r) => /insufficientPermissions|ACCESS_TOKEN_SCOPE_INSUFFICIENT/.test(r))) {
    return new CalendarApiError('Driftwall was not allowed to see your calendar. Sign in again and tick the calendar permission.', { status, code: 'scope' });
  }
  if (status === 429 || (status === 403 && reasons.some((r) => /rateLimit|RATE_LIMIT/i.test(r)))) {
    return new CalendarApiError('Google asked Driftwall to slow down. It will try again in a few minutes.', { status, code: 'rate_limited' });
  }
  if (status === 404) return new CalendarApiError('One of your calendars could not be found. It may have been deleted or unshared.', { status, code: 'not_found' });
  if (status >= 500) return new CalendarApiError('Google Calendar is having trouble right now. Driftwall will try again soon.', { status, code: 'server' });
  return new CalendarApiError(`Google Calendar said: ${err.message || `HTTP ${status}`}`, { status });
}

/** Follows "nextPageToken" for a few pages and returns every item. */
async function listAll(url, accessToken, fetchImpl, maxPages = 5) {
  const items = [];
  let pageToken = '';
  for (let i = 0; i < maxPages; i++) {
    const u = new URL(url);
    if (pageToken) u.searchParams.set('pageToken', pageToken);
    const body = await getJson(u.toString(), accessToken, fetchImpl);
    if (Array.isArray(body.items)) items.push(...body.items);
    pageToken = body.nextPageToken;
    if (!pageToken) break;
  }
  return items;
}

/**
 * Your calendars: { id, name, primary, selected, color, accessRole }.
 * "selected" is whether the calendar is ticked in Google Calendar itself.
 */
async function listCalendars(accessToken, fetchImpl = globalThis.fetch) {
  const url = `${API}/users/me/calendarList?maxResults=250&minAccessRole=freeBusyReader`;
  const items = await listAll(url, accessToken, fetchImpl);
  return items
    .filter((c) => c && c.id && !c.deleted && !c.hidden)
    .map((c) => ({
      id: String(c.id),
      name: String(c.summaryOverride || c.summary || c.id),
      primary: Boolean(c.primary),
      selected: Boolean(c.selected || c.primary),
      color: safeColor(c.backgroundColor) || '#5b5bd6',
      accessRole: String(c.accessRole || ''),
    }))
    .sort((a, b) => Number(b.primary) - Number(a.primary) || a.name.localeCompare(b.name));
}

/** Raw Google events for one calendar between two times. */
async function listEvents(accessToken, calendarId, { timeMin, timeMax }, fetchImpl = globalThis.fetch) {
  const params = new URLSearchParams({
    timeMin: new Date(timeMin).toISOString(),
    timeMax: new Date(timeMax).toISOString(),
    singleEvents: 'true', // repeating events come as separate days
    orderBy: 'startTime',
    maxResults: '100',
    // Only what the calendar shows. Attendees' names, attachments etc. are not downloaded.
    fields: 'nextPageToken,items(id,iCalUID,status,summary,description,location,start,end,colorId,eventType,transparency,htmlLink,attendees(self,responseStatus))',
  });
  return listAll(`${API}/calendars/${encodeURIComponent(calendarId)}/events?${params}`, accessToken, fetchImpl, 3);
}

function safeColor(c) {
  return /^#[0-9a-f]{6}$/i.test(String(c || '')) ? String(c).toLowerCase() : null;
}

const MAX_DESCRIPTION = 2000;
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', bull: '•', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' };

/**
 * An event's notes ("description") as plain text. Google Calendar stores them
 * as simple HTML (<br>, <b>, <ul><li>, <a href>) when typed in the website,
 * or as plain text when made by other apps. Links keep their address, lists
 * become "• " lines, and everything else that looks like HTML is dropped:
 * the result is only ever shown as text, never as HTML.
 */
function descriptionToText(raw) {
  let t = String(raw || '');
  if (!t.trim()) return '';
  if (/<[a-z!/][^>]*>/i.test(t)) {
    t = t
      .replace(/\r?\n/g, ' ')
      .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, '')
      .replace(/<a\b[^>]*?href\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a\s*>/gi, (_m, _q, d, s1, b, inner) => {
        const href = decodeEntities(d || s1 || b || '');
        const text = decodeEntities(inner.replace(/<[^>]*>/g, '')).trim();
        if (!text || text === href || href.replace(/^https?:\/\//, '').startsWith(text.replace(/^https?:\/\//, '').replace(/…$/, ''))) return href;
        return /^https?:\/\//i.test(href) ? `${text} (${href})` : text;
      })
      .replace(/<br\s*\/?>(\s*<(ul|ol)\b)/gi, '$1') // a list starts on its own line anyway
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<li\b[^>]*>/gi, '\n• ')
      .replace(/<\/li\s*>/gi, '')
      .replace(/<\/(p|div|ul|ol|h[1-6]|tr|blockquote)\s*>/gi, '\n')
      .replace(/<(ul|ol)\b[^>]*>/gi, '')
      .replace(/<(p|div|h[1-6]|tr|blockquote)\b[^>]*>/gi, '\n')
      .replace(/<[^>]*>/g, '');
    t = decodeEntities(t);
  }
  const lines = t.replace(/\r\n?/g, '\n').split('\n').map((l) => l.replace(/[ \t\u00a0]+/g, ' ').trim());
  const out = [];
  for (const l of lines) {
    if (!l && (!out.length || !out[out.length - 1])) continue; // no empty lines at the start or twice in a row
    out.push(l);
  }
  while (out.length && !out[out.length - 1]) out.pop();
  let text = out.join('\n');
  if (text.length > MAX_DESCRIPTION) text = `${text.slice(0, MAX_DESCRIPTION - 1).trimEnd()}…`;
  return text;
}

function decodeEntities(t) {
  return String(t)
    .replace(/&#(\d+);/g, (_m, n) => safeChar(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, n) => safeChar(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, name) => (name.toLowerCase() in ENTITIES ? ENTITIES[name.toLowerCase()] : m));
}

function safeChar(code) {
  return Number.isInteger(code) && code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : '';
}

/** Google's own link to an event, for opening it from the app (nothing else). */
function safeEventLink(link) {
  return /^https:\/\/(www\.)?google\.com\/calendar\/event\?/.test(String(link || '')) ? String(link) : '';
}

/** "2026-12-01" -> midnight at the start of that day on this PC. */
function localDay(dateText) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateText || ''));
  if (!m) return NaN;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
}

/**
 * Turns a Google event into what the agenda needs, or null for events that
 * should not be shown (cancelled, declined, working-location markers).
 */
function normalizeEvent(raw, calendar) {
  if (!raw || raw.status === 'cancelled') return null;
  if (raw.eventType === 'workingLocation') return null;
  const me = Array.isArray(raw.attendees) ? raw.attendees.find((a) => a && a.self) : null;
  if (me && me.responseStatus === 'declined') return null;
  const allDay = Boolean(raw.start && raw.start.date && !raw.start.dateTime);
  const start = allDay ? localDay(raw.start.date) : Date.parse(raw.start && raw.start.dateTime);
  let end = allDay ? localDay(raw.end && raw.end.date) : Date.parse(raw.end && raw.end.dateTime);
  if (!Number.isFinite(start)) return null;
  if (!Number.isFinite(end) || end < start) end = allDay ? start + DAY_MS : start;
  return {
    id: String(raw.id || ''),
    uid: String(raw.iCalUID || raw.id || ''),
    calendarId: calendar.id,
    calendarName: calendar.name,
    title: String(raw.summary || '').trim().slice(0, 200) || '(No title)',
    location: String(raw.location || '').trim().slice(0, 200),
    description: descriptionToText(raw.description),
    link: safeEventLink(raw.htmlLink),
    start,
    end,
    allDay,
    color: EVENT_COLORS[raw.colorId] || calendar.color,
    tentative: Boolean(me && me.responseStatus === 'tentative'),
  };
}

/** Which calendars to show: the user's own choice, else what Google shows. */
function chosenCalendars(calendars, choices = {}) {
  return calendars.filter((c) => (c.id in choices ? Boolean(choices[c.id]) : c.selected));
}

/** The start of the week that `now` is in. weekStart: 0 = Sunday, 1 = Monday, 6 = Saturday. */
function startOfWeek(now, weekStart = 0) {
  const d = new Date(now);
  const ws = [0, 1, 6].includes(Number(weekStart)) ? Number(weekStart) : 0;
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() - ws + 7) % 7)).getTime();
}

/**
 * The time window to download: from the start of this week (so the week view
 * can show what already happened) to the end of the last day the calendar shows.
 */
function agendaWindow(now, daysAhead, weekStart = 0) {
  const d = new Date(now);
  const days = Math.max(7, Math.min(31, Math.round(Number(daysAhead) || 7)));
  const end = new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime();
  // Google filters timeMin by an event's END time, so events that are on
  // right now are included too.
  return { timeMin: startOfWeek(now, weekStart), timeMax: end };
}

/**
 * Your Google Calendar settings that change how the week looks.
 * @returns {Promise<{weekStart: number, hour24: boolean|null, hideWeekends: boolean}>}
 */
async function getPrefs(accessToken, fetchImpl = globalThis.fetch) {
  const body = await getJson(`${API}/users/me/settings?maxResults=250&fields=items(id,value)`, accessToken, fetchImpl);
  const map = {};
  for (const it of Array.isArray(body.items) ? body.items : []) if (it && it.id) map[it.id] = String(it.value);
  const ws = Number(map.weekStart);
  return {
    weekStart: [0, 1, 6].includes(ws) && map.weekStart !== undefined ? ws : 0,
    hour24: map.format24HourTime === 'true' ? true : map.format24HourTime === 'false' ? false : null,
    hideWeekends: map.hideWeekends === 'true',
  };
}

const DEFAULT_PREFS = Object.freeze({ weekStart: 0, hour24: null, hideWeekends: false });

/**
 * Downloads everything the calendar shows: every chosen calendar's events,
 * merged and sorted, and your week settings. One calendar failing (for
 * example an old shared calendar) does not stop the rest.
 * @returns {Promise<{calendars: object[], events: object[], problems: string[], prefs: object}>}
 */
async function fetchAgenda({ accessToken, choices, daysAhead, now = Date.now(), fetchImpl = globalThis.fetch }) {
  const [calendars, prefs] = await Promise.all([
    listCalendars(accessToken, fetchImpl),
    // Nice to have: without it, weeks start on Sunday and times use this PC's format.
    getPrefs(accessToken, fetchImpl).catch((err) => {
      if (['unauthorized', 'api_disabled', 'network'].includes(err.code)) throw err;
      return { ...DEFAULT_PREFS };
    }),
  ]);
  const range = agendaWindow(now, daysAhead, prefs.weekStart);
  const chosen = chosenCalendars(calendars, choices);
  const problems = [];
  const lists = await Promise.all(chosen.map(async (cal) => {
    try {
      return (await listEvents(accessToken, cal.id, range, fetchImpl)).map((e) => normalizeEvent(e, cal)).filter(Boolean);
    } catch (err) {
      // Signing in again or turning on the API affects every calendar: report it as a whole.
      if (['unauthorized', 'api_disabled', 'scope', 'network'].includes(err.code)) throw err;
      problems.push(`${cal.name}: ${err.message}`);
      return [];
    }
  }));
  return { calendars, events: mergeEvents(lists.flat(), range.timeMin), problems, prefs };
}

/**
 * Sorts events (all-day first on each day, then by time), drops ones that
 * ended before `from`, and removes the same meeting appearing in two calendars.
 */
function mergeEvents(events, from = Date.now()) {
  const seen = new Set();
  const out = [];
  const sorted = events
    .filter((e) => e.end > from || (e.end === e.start && e.start >= from))
    .sort((a, b) => a.start - b.start || Number(b.allDay) - Number(a.allDay) || a.end - b.end || a.title.localeCompare(b.title));
  for (const e of sorted) {
    const key = `${e.uid}|${e.start}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(e);
    if (out.length >= MAX_EVENTS) break;
  }
  return out;
}

module.exports = {
  listCalendars,
  listEvents,
  fetchAgenda,
  normalizeEvent,
  descriptionToText,
  mergeEvents,
  chosenCalendars,
  agendaWindow,
  startOfWeek,
  getPrefs,
  DEFAULT_PREFS,
  CalendarApiError,
  EVENT_COLORS,
  ENABLE_API_URL,
};
