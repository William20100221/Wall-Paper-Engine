/*
 * Driftwall - Windows personalization app
 * Copyright (c) 2026 William (William20100221). Licensed under the MIT License.
 *
 * calendar/google-calendar.js - reads your calendars and upcoming events from
 * the Google Calendar API (read-only) and turns them into a simple agenda.
 */
'use strict';

const API = 'https://www.googleapis.com/calendar/v3';
const REQUEST_TIMEOUT_MS = 30 * 1000;
const MAX_EVENTS = 150;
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
    // Only what the agenda shows. Descriptions, attendees' names etc. are not downloaded.
    fields: 'nextPageToken,items(id,iCalUID,status,summary,location,start,end,colorId,eventType,transparency,attendees(self,responseStatus))',
  });
  return listAll(`${API}/calendars/${encodeURIComponent(calendarId)}/events?${params}`, accessToken, fetchImpl, 3);
}

function safeColor(c) {
  return /^#[0-9a-f]{6}$/i.test(String(c || '')) ? String(c).toLowerCase() : null;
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

/** The time window the agenda covers: from now to the end of the last day. */
function agendaWindow(now, daysAhead) {
  const d = new Date(now);
  const startOfToday = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.max(1, Math.min(31, Math.round(Number(daysAhead) || 7)));
  const end = new Date(startOfToday);
  end.setDate(end.getDate() + days);
  // Google filters timeMin by an event's END time, so events that are on
  // right now are still included.
  return { timeMin: now, timeMax: end.getTime() };
}

/**
 * Downloads the agenda: every chosen calendar's events, merged and sorted.
 * One calendar failing (for example an old shared calendar) does not stop the rest.
 * @returns {Promise<{calendars: object[], events: object[], problems: string[]}>}
 */
async function fetchAgenda({ accessToken, choices, daysAhead, now = Date.now(), fetchImpl = globalThis.fetch }) {
  const calendars = await listCalendars(accessToken, fetchImpl);
  const range = agendaWindow(now, daysAhead);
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
  return { calendars, events: mergeEvents(lists.flat(), now), problems };
}

/**
 * Sorts events (all-day first on each day, then by time), drops ones that
 * have ended, and removes the same meeting appearing in two calendars.
 */
function mergeEvents(events, now = Date.now()) {
  const seen = new Set();
  const out = [];
  const sorted = events
    .filter((e) => e.end > now || (e.end === e.start && e.start >= now))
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
  mergeEvents,
  chosenCalendars,
  agendaWindow,
  CalendarApiError,
  EVENT_COLORS,
  ENABLE_API_URL,
};
