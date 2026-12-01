/*
 * Driftwall - Windows personalization app
 * Copyright (c) 2026 William (William20100221). Licensed under the MIT License.
 *
 * calendar.js - draws the Google Calendar card on the desktop.
 *
 * Used by the wallpaper windows and, for its preview, by the Calendar page in
 * the app. Event names come from your calendar, so they are only ever put on
 * the page as plain text (never as HTML).
 */
(function (root) {
  'use strict';

  const DAY_MS = 24 * 60 * 60 * 1000;
  const ROWS = { small: 6, medium: 8, large: 11 };

  function startOfDay(t) {
    const d = new Date(t);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  }

  function addDays(dayStart, n) {
    const d = new Date(dayStart);
    d.setDate(d.getDate() + n);
    return d.getTime();
  }

  const fmt = {
    time: (t) => new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }),
    day: (t) => new Date(t).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }),
    weekday: (t) => new Date(t).toLocaleDateString(undefined, { weekday: 'long' }),
    date: (t) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'long' }),
  };

  /**
   * Puts events under day headings: Today, Tomorrow, then "Wed 3 Dec".
   * An event that is already going on (like a holiday that started
   * yesterday) is listed under Today.
   * @returns {{label: string, day: number, events: object[]}[]}
   */
  function groupEvents(events, now, maxRows = Infinity) {
    const today = startOfDay(now);
    const groups = [];
    let rows = 0;
    for (const e of events || []) {
      if (!(e.end > now || (e.end === e.start && e.start >= now))) continue; // over already
      if (rows >= maxRows) break;
      const day = Math.max(today, startOfDay(e.start));
      let g = groups[groups.length - 1];
      if (!g || g.day !== day) {
        const label = day === today ? 'Today' : day === addDays(today, 1) ? 'Tomorrow' : fmt.day(day);
        g = { label, day, events: [] };
        groups.push(g);
      }
      g.events.push(e);
      rows++;
    }
    for (const g of groups) {
      // All-day events first, then by start time.
      g.events.sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start - b.start || a.end - b.end);
    }
    return groups;
  }

  /** The small grey line under an event's name. */
  function metaFor(e, now) {
    const parts = [];
    if (e.allDay) {
      const lastDay = e.end - DAY_MS;
      parts.push(lastDay > startOfDay(now) && startOfDay(lastDay) > startOfDay(e.start) ? `All day, until ${fmt.day(lastDay)}` : 'All day');
    } else if (e.start <= now && now < e.end) {
      parts.push(`Now, until ${fmt.time(e.end)}`);
    } else if (e.start > now && e.start - now <= 60 * 60 * 1000) {
      const mins = Math.max(1, Math.round((e.start - now) / 60000));
      parts.push(`In ${mins} min`, e.end > e.start ? `${fmt.time(e.start)} - ${fmt.time(e.end)}` : fmt.time(e.start));
    } else {
      parts.push(e.end > e.start ? `${fmt.time(e.start)} - ${fmt.time(e.end)}` : fmt.time(e.start));
    }
    if (e.tentative) parts.push('Maybe');
    if (e.location) parts.push(e.location);
    return parts.join(' · ');
  }

  function isNow(e, now) {
    return !e.allDay && e.start <= now && now < e.end;
  }

  function safeColor(c) {
    return /^#[0-9a-f]{6}$/i.test(String(c || '')) ? c : '#8b8bf0';
  }

  /**
   * Fills `el` with the card for `data` (see CalendarService.overlayData).
   * @param {HTMLElement} el
   * @param {object} data
   * @param {number} [now]
   */
  function renderCard(el, data, now = Date.now()) {
    const doc = el.ownerDocument;
    const make = (tag, cls, text) => {
      const n = doc.createElement(tag);
      if (cls) n.className = cls;
      if (text !== undefined) n.textContent = text;
      return n;
    };
    const size = ROWS[data.size] ? data.size : 'medium';
    el.className = `dw-cal pos-${data.position || 'top-right'} size-${size}`;
    const ins = data.insets || {};
    el.style.setProperty('--inset-top', `${ins.top || 0}px`);
    el.style.setProperty('--inset-right', `${ins.right || 0}px`);
    el.style.setProperty('--inset-bottom', `${ins.bottom || 0}px`);
    el.style.setProperty('--inset-left', `${ins.left || 0}px`);

    const head = make('div', 'dw-cal-head');
    head.append(make('div', 'dw-cal-weekday', fmt.weekday(now)), make('div', 'dw-cal-date', fmt.date(now)));
    const body = make('div', 'dw-cal-body');
    if (data.message) body.append(make('div', 'dw-cal-note', data.message));

    const events = data.events || [];
    const maxRows = ROWS[size];
    const groups = groupEvents(events, now, maxRows);
    const shown = groups.reduce((n, g) => n + g.events.length, 0);
    const upcoming = events.filter((e) => e.end > now || (e.end === e.start && e.start >= now)).length;
    if (!groups.length && !data.message) {
      const days = Number(data.daysAhead) || 7;
      body.append(make('div', 'dw-cal-empty', days === 1 ? 'Nothing else on your calendar today' : `Nothing on your calendar for the next ${days} days`));
    }
    for (const g of groups) {
      const group = make('div', 'dw-cal-group');
      group.append(make('div', 'dw-cal-label', g.label));
      for (const e of g.events) {
        const row = make('div', `dw-cal-event${isNow(e, now) ? ' now' : ''}${e.tentative ? ' tentative' : ''}`);
        const bar = make('i', 'dw-cal-bar');
        bar.style.background = safeColor(e.color);
        const text = make('div', 'dw-cal-text');
        text.append(make('div', 'dw-cal-title', e.title), make('div', 'dw-cal-meta', metaFor(e, now)));
        row.append(bar, text);
        group.append(row);
      }
      body.append(group);
    }
    const foot = upcoming > shown ? make('div', 'dw-cal-foot', `+${upcoming - shown} more`) : null;
    el.replaceChildren(head, body, ...(foot ? [foot] : []));
  }

  // ---- In the wallpaper window ----------------------------------------------------

  let current = null;
  let timer = null;
  let pausedCheck = () => false;

  function draw() {
    const el = typeof document !== 'undefined' && document.getElementById('calendar');
    if (!el) return;
    if (!current) { el.hidden = true; el.replaceChildren(); return; }
    renderCard(el, current);
    el.hidden = false;
  }

  /** Shows the card with new data (null hides it). Redraws every 30 seconds for "Now" and "In 5 min". */
  function show(data) {
    current = data || null;
    clearInterval(timer);
    timer = null;
    if (current) timer = setInterval(() => { if (!pausedCheck()) draw(); }, 30 * 1000);
    draw();
  }

  const api = {
    show,
    refresh: draw,
    setPausedCheck: (fn) => { pausedCheck = typeof fn === 'function' ? fn : () => false; },
    renderCard,
    groupEvents,
    metaFor,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DriftwallCalendar = api;
})(typeof window !== 'undefined' ? window : globalThis);
