/*
 * Driftwall - Windows personalization app
 * Copyright (c) 2026 William (William20100221). Licensed under the MIT License.
 *
 * calendar.js - draws your Google Calendar on the desktop.
 *
 * Two layouts, both in the same frosted-glass style:
 *  - "week": a week grid over the whole wallpaper, like Google Calendar's
 *    week view (days side by side, hours down the side, all-day bars on top,
 *    a red line at the current time).
 *  - "agenda": a small bar in a corner listing what's next.
 *
 * With "Show event details" on, the notes of what's on now and next are shown
 * too: in a panel beside the week, or under those events in the bar.
 *
 * The wallpaper sits behind the desktop icons, so nothing here can be
 * clicked: nothing is drawn to look like a button or a link (web addresses
 * in notes are shortened plain text).
 *
 * Used by the wallpaper windows and, for its preview, by the Calendar page in
 * the app. Event names come from your calendar, so they are only ever put on
 * the page as plain text (never as HTML).
 */
(function (root) {
  'use strict';

  const DAY_MS = 24 * 60 * 60 * 1000;
  const HOUR_MS = 60 * 60 * 1000;
  const SIZES = ['small', 'medium', 'large'];
  const MAX_ALL_DAY_LANES = 4;
  /** One desktop icon "cell" at the normal icon size, in screen points (DIPs). */
  const ICON_CELL = { row: 100, col: 80 };

  function startOfDay(t) {
    const d = new Date(t);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  }

  function addDays(dayStart, n) {
    const d = new Date(dayStart);
    d.setDate(d.getDate() + n);
    return d.getTime();
  }

  /**
   * Date and time formats. `hour24` comes from your Google Calendar settings
   * ("Use 24-hour format"); when it's unknown, this PC's format is used.
   */
  function formats(prefs = {}) {
    const h12 = typeof prefs.hour24 === 'boolean' ? !prefs.hour24 : undefined;
    return {
      time: (t) => new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', hour12: h12 }),
      hour: (h) => new Date(2000, 0, 1, h).toLocaleTimeString(undefined, h12 === false
        ? { hour: '2-digit', minute: '2-digit', hour12: false }
        : { hour: 'numeric', hour12: h12 }),
      day: (t) => new Date(t).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }),
      weekdayShort: (t) => new Date(t).toLocaleDateString(undefined, { weekday: 'short' }),
      weekday: (t) => new Date(t).toLocaleDateString(undefined, { weekday: 'long' }),
      date: (t) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'long' }),
      dayNumber: (t) => String(new Date(t).getDate()),
      month: (t) => new Date(t).toLocaleDateString(undefined, { month: 'long', year: 'numeric' }),
      monthShort: (t) => new Date(t).toLocaleDateString(undefined, { month: 'short' }),
    };
  }
  const defaultFormats = formats();

  function safeColor(c) {
    return /^#[0-9a-f]{6}$/i.test(String(c || '')) ? String(c) : '#8b8bf0';
  }

  /** Dark text on light event colours (like Google's yellow), white text on the rest. */
  function textOn(color) {
    const n = parseInt(safeColor(color).slice(1), 16);
    const lin = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    const lum = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
    return lum > 0.42 ? '#1d1d22' : '#ffffff';
  }

  function hexToRgba(color, alpha) {
    const n = parseInt(safeColor(color).slice(1), 16);
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
  }

  /** Room left free for the desktop icons, in screen points. */
  function iconRoom(data) {
    const n = Math.max(1, Math.min(6, Math.round(Number(data.iconRows) || 2)));
    if (data.iconRoom === 'top') return { top: n * ICON_CELL.row, left: 0 };
    if (data.iconRoom === 'left') return { top: 0, left: n * ICON_CELL.col };
    return { top: 0, left: 0 };
  }

  // ---- The agenda bar ---------------------------------------------------------

  /**
   * Puts events under day headings: Today, Tomorrow, then "Wed 3 Dec".
   * An event that is already going on (like a holiday that started
   * yesterday) is listed under Today. Events that are over are left out.
   * @returns {{label: string, day: number, events: object[]}[]}
   */
  function groupEvents(events, now, maxRows = Infinity, f = defaultFormats) {
    const today = startOfDay(now);
    const groups = [];
    let rows = 0;
    for (const e of events || []) {
      if (!(e.end > now || (e.end === e.start && e.start >= now))) continue; // over already
      if (rows >= maxRows) break;
      const day = Math.max(today, startOfDay(e.start));
      let g = groups[groups.length - 1];
      if (!g || g.day !== day) {
        const label = day === today ? 'Today' : day === addDays(today, 1) ? 'Tomorrow' : f.day(day);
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
  function metaFor(e, now, f = defaultFormats) {
    const parts = [];
    if (e.allDay) {
      const lastDay = e.end - DAY_MS;
      parts.push(lastDay > startOfDay(now) && startOfDay(lastDay) > startOfDay(e.start) ? `All day, until ${f.day(lastDay)}` : 'All day');
    } else if (e.start <= now && now < e.end) {
      parts.push(`Now, until ${f.time(e.end)}`);
    } else if (e.start > now && e.start - now <= HOUR_MS) {
      const mins = Math.max(1, Math.round((e.start - now) / 60000));
      parts.push(`In ${mins} min`, e.end > e.start ? `${f.time(e.start)} - ${f.time(e.end)}` : f.time(e.start));
    } else {
      parts.push(e.end > e.start ? `${f.time(e.start)} - ${f.time(e.end)}` : f.time(e.start));
    }
    if (e.tentative) parts.push('Maybe');
    if (e.location) parts.push(e.location);
    return parts.join(' · ');
  }

  function isNow(e, now) {
    return !e.allDay && e.start <= now && now < e.end;
  }

  // ---- Event details (the notes of what's on now and next) -----------------------

  /**
   * The events whose notes are shown: what's on now (at most 2) and what's
   * next (1, or 2 when nothing is on). All-day events are left out.
   */
  function detailEvents(events, now) {
    const timed = (events || []).filter((e) => !e.allDay && e.end - e.start < DAY_MS);
    const ongoing = timed.filter((e) => e.start <= now && now < e.end).sort((a, b) => a.start - b.start);
    const upcoming = timed.filter((e) => e.start > now).sort((a, b) => a.start - b.start);
    return [...ongoing.slice(0, 2), ...upcoming.slice(0, ongoing.length ? 1 : 2)];
  }

  /** "Now", "In 25 min", "Later today", "Tomorrow", "Wed 9 Dec". */
  function detailLabel(e, now, f = defaultFormats) {
    if (e.start <= now && now < e.end) return 'Now';
    const mins = Math.round((e.start - now) / 60000);
    if (mins <= 60) return `In ${Math.max(1, mins)} min`;
    const day = startOfDay(e.start);
    const today = startOfDay(now);
    if (day === today) return 'Later today';
    if (day === addDays(today, 1)) return 'Tomorrow';
    return f.day(e.start);
  }

  /** "docs.pytorch.org/…/tensors_tutorial.html": a long web address, short enough to read. */
  function shortUrl(url) {
    try {
      const u = new URL(url);
      const host = u.host.replace(/^www\./, '');
      const parts = u.pathname.split('/').filter(Boolean);
      const full = `${host}${u.pathname === '/' ? '' : u.pathname}`;
      if (full.length <= 38) return full;
      return parts.length ? `${host}/…/${parts[parts.length - 1].slice(0, 30)}` : host;
    } catch {
      return url.length > 38 ? `${url.slice(0, 37)}…` : url;
    }
  }

  /**
   * Splits notes into lines for the wallpaper: bullet lines become list
   * items and web addresses are shortened (they can't be clicked there).
   * @returns {{kind: 'text'|'item'|'gap', parts: {text: string, url?: boolean}[]}[]}
   */
  function noteLines(text) {
    const out = [];
    for (const raw of String(text || '').split('\n')) {
      const line = raw.trim();
      if (!line) { if (out.length && out[out.length - 1].kind !== 'gap') out.push({ kind: 'gap', parts: [] }); continue; }
      const m = /^(?:[•◦▪●·*-]|\d{1,2}[.)])\s+(.*)$/.exec(line);
      const body = m ? m[1] : line;
      const parts = [];
      let last = 0;
      for (const u of body.matchAll(/https?:\/\/[^\s<>()"']+[^\s<>()"'.,;:!?]/g)) {
        if (u.index > last) parts.push({ text: body.slice(last, u.index) });
        parts.push({ text: shortUrl(u[0]), url: true });
        last = u.index + u[0].length;
      }
      if (last < body.length) parts.push({ text: body.slice(last) });
      out.push({ kind: m ? 'item' : 'text', parts });
    }
    while (out.length && out[out.length - 1].kind === 'gap') out.pop();
    return out;
  }

  function appendNotes(box, text, make) {
    for (const l of noteLines(text)) {
      const line = make('div', `dw-note-${l.kind}`);
      for (const p of l.parts) line.append(p.url ? make('span', 'dw-note-url', p.text) : p.text);
      box.append(line);
    }
  }

  /** The "Now / Next" panel beside the week view, like Google Calendar's event details. */
  function renderDetails(data, now, make, f) {
    const side = make('div', 'dw-wk-side');
    const list = detailEvents(data.events, now);
    if (!list.length) {
      side.append(make('div', 'dw-det-label', 'Coming up'), make('div', 'dw-det-empty', 'Nothing else on your calendar this week'));
      return side;
    }
    for (const e of list) {
      const block = make('div', `dw-det${isNow(e, now) ? ' now' : ''}${e.tentative ? ' tentative' : ''}`);
      block.append(make('div', 'dw-det-label', detailLabel(e, now, f)));
      const title = make('div', 'dw-det-title');
      const dot = make('i', 'dw-det-dot');
      dot.style.background = safeColor(e.color);
      title.append(dot, make('span', null, e.title));
      const when = e.end > e.start ? `${f.time(e.start)} – ${f.time(e.end)}` : f.time(e.start);
      const meta = [when, e.tentative ? 'Maybe' : '', e.location || ''].filter(Boolean).join(' · ');
      block.append(title, make('div', 'dw-det-meta', meta));
      if (e.description) {
        const notes = make('div', 'dw-det-notes');
        appendNotes(notes, e.description, make);
        block.append(notes);
      }
      side.append(block);
    }
    return side;
  }

  /** Fades out notes that don't fit, instead of cutting a line in half. */
  function markClipped(el) {
    for (const n of el.querySelectorAll('.dw-det-notes, .dw-cal-notes')) {
      n.classList.toggle('clipped', n.scrollHeight > n.clientHeight + 1);
    }
  }

  function renderAgenda(el, data, now, make, f) {
    const head = make('div', 'dw-cal-head');
    head.append(make('div', 'dw-cal-weekday', f.weekday(now)), make('div', 'dw-cal-date', f.date(now)));
    const body = make('div', 'dw-cal-body');
    if (data.message) body.append(make('div', 'dw-cal-note', data.message));

    // As many events as fit (see fitAgenda); never a "+N more" line, because
    // nothing on the wallpaper can be clicked.
    const groups = groupEvents(data.events || [], now, 60, f);
    const withNotes = data.details === 'off' ? new Set() : new Set(detailEvents(data.events, now));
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
        text.append(make('div', 'dw-cal-title', e.title), make('div', 'dw-cal-meta', metaFor(e, now, f)));
        if (withNotes.has(e) && e.description) {
          const notes = make('div', 'dw-cal-notes');
          appendNotes(notes, e.description, make);
          text.append(notes);
        }
        row.append(bar, text);
        group.append(row);
      }
      body.append(group);
    }
    el.replaceChildren(head, body);
  }

  /** Drops the last events until the bar fits on the screen. */
  function fitAgenda(el) {
    if (!el.clientHeight) return; // not on screen (yet)
    for (let i = 0; i < 200 && el.scrollHeight > el.clientHeight + 1; i++) {
      const rows = el.querySelectorAll('.dw-cal-event');
      if (rows.length <= 1) break;
      const last = rows[rows.length - 1];
      const group = last.parentNode;
      last.remove();
      if (!group.querySelector('.dw-cal-event')) group.remove();
    }
  }

  // ---- The week view ------------------------------------------------------------

  /**
   * The days the week view shows.
   * @param {number} now
   * @param {{mode?: 'week'|'rolling', weekStart?: number, hideWeekends?: boolean}} [opts]
   *   mode "week": this week, starting on your Google Calendar's first day of
   *   the week (0 = Sunday, 1 = Monday, 6 = Saturday). "rolling": today and the next 6 days.
   * @returns {number[]} the start of each day
   */
  function weekDays(now, { mode = 'week', weekStart = 0, hideWeekends = false } = {}) {
    const today = startOfDay(now);
    const ws = [0, 1, 6].includes(Number(weekStart)) ? Number(weekStart) : 0;
    const first = mode === 'rolling' ? today : addDays(today, -((new Date(today).getDay() - ws + 7) % 7));
    const days = [];
    for (let i = 0; i < 7; i++) {
      const d = addDays(first, i);
      const wd = new Date(d).getDay();
      if (hideWeekends && (wd === 0 || wd === 6) && d !== today) continue;
      days.push(d);
    }
    return days;
  }

  /** All-day events, and timed ones of 24 hours or more, go in the row at the top (like Google). */
  function isAllDayLike(e) {
    return Boolean(e.allDay) || e.end - e.start >= DAY_MS;
  }

  /**
   * Places all-day events as bars across the days they cover, in lanes so
   * they never overlap.
   * @returns {{items: {e: object, from: number, to: number, lane: number}[], lanes: number}}
   */
  function layoutAllDay(events, days) {
    const items = [];
    for (const e of events || []) {
      if (!isAllDayLike(e)) continue;
      let from = -1;
      let to = -1;
      for (let i = 0; i < days.length; i++) {
        if (e.start < addDays(days[i], 1) && e.end > days[i]) {
          if (from < 0) from = i;
          to = i;
        }
      }
      if (from >= 0) items.push({ e, from, to, lane: 0 });
    }
    // Longer bars first, so they sit on top like in Google Calendar.
    items.sort((a, b) => a.from - b.from || (b.to - b.from) - (a.to - a.from) || a.e.start - b.e.start || String(a.e.title).localeCompare(String(b.e.title)));
    const laneEnds = [];
    for (const it of items) {
      let lane = laneEnds.findIndex((end) => end < it.from);
      if (lane < 0) { lane = laneEnds.length; laneEnds.push(-1); }
      laneEnds[lane] = it.to;
      it.lane = lane;
    }
    return { items, lanes: laneEnds.length };
  }

  /** Hours since the start of `dayStart` (24 for midnight at the end of it), correct across daylight saving changes. */
  function hourOf(t, dayStart) {
    if (t >= addDays(dayStart, 1)) return 24;
    if (t <= dayStart) return 0;
    const d = new Date(t);
    return d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600;
  }

  /**
   * Cuts timed events into one piece per day and puts events that happen at
   * the same time side by side, the way Google Calendar does.
   * @param {object[]} events
   * @param {number[]} days
   * @param {{minMs?: number}} [opts] minMs: short events still take this much room
   * @returns {{e: object, day: number, start: number, end: number, col: number, cols: number}[][]} one list per day
   */
  function layoutTimed(events, days, { minMs = 30 * 60 * 1000 } = {}) {
    const perDay = days.map(() => []);
    for (const e of events || []) {
      if (isAllDayLike(e)) continue;
      for (let i = 0; i < days.length; i++) {
        const dayEnd = addDays(days[i], 1);
        const start = Math.max(e.start, days[i]);
        const end = Math.min(e.end, dayEnd);
        const inDay = end > start || (e.start === e.end && e.start >= days[i] && e.start < dayEnd);
        if (inDay) perDay[i].push({ e, day: i, start, end: Math.max(start, end), col: 0, cols: 1 });
      }
    }
    for (const segs of perDay) {
      segs.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));
      let cluster = [];
      let clusterEnd = -Infinity;
      let columns = [];
      const close = () => { for (const s of cluster) s.cols = columns.length; cluster = []; columns = []; };
      for (const s of segs) {
        const shownEnd = Math.max(s.end, s.start + minMs);
        if (s.start >= clusterEnd) { close(); clusterEnd = -Infinity; }
        let col = columns.findIndex((end) => end <= s.start);
        if (col < 0) { col = columns.length; columns.push(0); }
        columns[col] = shownEnd;
        s.col = col;
        cluster.push(s);
        clusterEnd = Math.max(clusterEnd, shownEnd);
      }
      close();
    }
    return perDay;
  }

  /**
   * Which hours the grid shows: 8 AM to 6 PM, stretched to fit every event of
   * the week (and the current time), always at least `minSpan` hours.
   */
  function hourRange(perDay, days, now, { from = 8, to = 18, minSpan = 10 } = {}) {
    let lo = from;
    let hi = to;
    perDay.forEach((segs, i) => {
      for (const s of segs) {
        lo = Math.min(lo, Math.floor(hourOf(s.start, days[i])));
        hi = Math.max(hi, Math.ceil(hourOf(Math.max(s.end, s.start + 15 * 60 * 1000), days[i])));
      }
    });
    const today = startOfDay(now);
    if (days.includes(today)) {
      const h = hourOf(now, today);
      if (h >= 6) { lo = Math.min(lo, Math.floor(h)); hi = Math.max(hi, Math.min(24, Math.floor(h) + 1)); }
    }
    lo = Math.max(0, lo);
    hi = Math.min(24, hi);
    while (hi - lo < minSpan) {
      if (hi < 24) hi++;
      else if (lo > 0) lo--;
      else break;
    }
    return { lo, hi };
  }

  /** "GMT+13", like the label in the corner of Google Calendar's week view. */
  function zoneLabel(now) {
    const off = -new Date(now).getTimezoneOffset();
    const sign = off < 0 ? '-' : '+';
    const h = Math.floor(Math.abs(off) / 60);
    const m = Math.abs(off) % 60;
    return `GMT${sign}${h}${m ? `:${String(m).padStart(2, '0')}` : ''}`;
  }

  function weekTitle(days, f) {
    const a = days[0];
    const b = days[days.length - 1];
    const da = new Date(a);
    const db = new Date(b);
    if (da.getMonth() === db.getMonth() && da.getFullYear() === db.getFullYear()) return f.month(a);
    if (da.getFullYear() === db.getFullYear()) return `${f.monthShort(a)} – ${f.monthShort(b)} ${db.getFullYear()}`;
    return `${f.monthShort(a)} ${da.getFullYear()} – ${f.monthShort(b)} ${db.getFullYear()}`;
  }

  function renderWeek(el, data, now, make, f) {
    const days = weekDays(now, { mode: data.weekMode, weekStart: data.prefs && data.prefs.weekStart, hideWeekends: data.prefs && data.prefs.hideWeekends });
    const events = data.events || [];
    const today = startOfDay(now);
    const allDay = layoutAllDay(events, days);
    const perDay = layoutTimed(events, days);
    const { lo, hi } = hourRange(perDay, days, now);
    const span = hi - lo;
    const pct = (h) => `${((h - lo) / span) * 100}%`;
    el.style.setProperty('--days', String(days.length));

    // Title row: "December 2026" and, when there is one, a short status line.
    const head = make('div', 'dw-wk-head');
    head.append(make('div', 'dw-wk-title', weekTitle(days, f)));
    const anyThisWeek = events.some((e) => e.end > days[0] && e.start < addDays(days[days.length - 1], 1));
    const status = data.message || (anyThisWeek ? '' : 'Nothing on your calendar this week');
    if (status) head.append(make('div', 'dw-wk-status', status));

    // Day names and dates, today in a circle.
    const dayRow = make('div', 'dw-wk-days');
    dayRow.append(make('div', 'dw-wk-zone', zoneLabel(now)));
    for (const d of days) {
      const cell = make('div', `dw-wk-day${d === today ? ' today' : ''}${d < today ? ' past' : ''}`);
      cell.append(make('div', 'dw-wk-dname', f.weekdayShort(d)), make('div', 'dw-wk-dnum', f.dayNumber(d)));
      dayRow.append(cell);
    }

    // All-day bars.
    const allRow = make('div', 'dw-wk-allday');
    allRow.append(make('div', 'dw-wk-gutter'));
    const lanes = Math.min(allDay.lanes, MAX_ALL_DAY_LANES);
    const allArea = make('div', 'dw-wk-allarea');
    allArea.style.setProperty('--lanes', String(lanes));
    for (const it of allDay.items) {
      if (it.lane >= MAX_ALL_DAY_LANES) continue;
      const bar = make('div', `dw-wk-allev${it.e.end <= today ? ' past' : ''}${it.e.tentative ? ' tentative' : ''}`);
      bar.style.left = `calc(${(it.from / days.length) * 100}% + 2px)`;
      bar.style.width = `calc(${((it.to - it.from + 1) / days.length) * 100}% - 4px)`;
      bar.style.top = `calc(${it.lane} * var(--lane))`;
      bar.style.background = hexToRgba(it.e.color, 0.82);
      bar.style.color = textOn(it.e.color);
      bar.append(make('span', 'dw-wk-evtitle', it.e.title));
      allArea.append(bar);
    }
    allRow.append(allArea);

    // The hour grid.
    const grid = make('div', 'dw-wk-grid');
    const hours = make('div', 'dw-wk-hours');
    const body = make('div', 'dw-wk-body');
    for (let h = lo; h <= hi; h++) {
      if (h > lo && h < hi) {
        const label = make('div', 'dw-wk-hour', f.hour(h));
        label.style.top = pct(h);
        hours.append(label);
      }
      const line = make('div', 'dw-wk-line');
      line.style.top = pct(h);
      body.append(line);
    }
    days.forEach((d, i) => {
      const col = make('div', `dw-wk-col${d === today ? ' today' : ''}`);
      col.style.left = `${(i / days.length) * 100}%`;
      col.style.width = `${100 / days.length}%`;
      for (const s of perDay[i]) {
        const startH = Math.max(lo, hourOf(s.start, d));
        const endH = Math.min(hi, Math.max(hourOf(s.end, d), startH));
        if (endH < lo || startH > hi) continue;
        const short = s.end - s.start < 50 * 60 * 1000;
        const ev = make('div', `dw-wk-ev${short ? ' short' : ''}${s.end <= now ? ' past' : ''}${isNow(s.e, now) ? ' now' : ''}${s.e.tentative ? ' tentative' : ''}`);
        ev.style.top = pct(startH);
        ev.style.height = `max(calc(${((endH - startH) / span) * 100}% - 2px), var(--ev-min))`;
        ev.style.left = `calc(${(s.col / s.cols) * 100}% + 1px)`;
        ev.style.width = `calc(${100 / s.cols}% - 3px)`;
        ev.style.background = hexToRgba(s.e.color, 0.84);
        ev.style.color = textOn(s.e.color);
        const time = s.e.end > s.e.start ? `${f.time(s.e.start)} – ${f.time(s.e.end)}` : f.time(s.e.start);
        if (short) {
          ev.append(make('span', 'dw-wk-evtitle', s.e.title), make('span', 'dw-wk-evtime', `, ${f.time(s.e.start)}`));
        } else {
          ev.append(make('div', 'dw-wk-evtitle', s.e.title), make('div', 'dw-wk-evtime', s.e.location ? `${time} · ${s.e.location}` : time));
        }
        col.append(ev);
      }
      if (d === today) {
        const h = hourOf(now, today);
        if (h >= lo && h <= hi) {
          const line = make('div', 'dw-wk-now');
          line.style.top = pct(h);
          col.append(line);
        }
      }
      body.append(col);
    });
    grid.append(hours, body);
    const main = make('div', 'dw-wk-main');
    main.append(head, dayRow, allRow, grid);
    if (data.details === 'off') el.replaceChildren(main);
    else el.replaceChildren(main, renderDetails(data, now, make, f));
  }

  // ---- Both layouts -------------------------------------------------------------

  /**
   * Fills `el` with the calendar for `data` (see CalendarService.overlayData).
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
    const f = formats(data.prefs || {});
    const size = SIZES.includes(data.size) ? data.size : 'medium';
    const week = data.layout === 'week';
    const details = data.details === 'off' ? '' : ' with-details';
    el.className = week ? `dw-cal dw-week size-${size}${details}` : `dw-cal pos-${data.position || 'top-right'} size-${size}`;
    const ins = data.insets || {};
    const room = iconRoom(data);
    el.style.setProperty('--inset-top', `${(ins.top || 0) + room.top}px`);
    el.style.setProperty('--inset-right', `${ins.right || 0}px`);
    el.style.setProperty('--inset-bottom', `${ins.bottom || 0}px`);
    el.style.setProperty('--inset-left', `${(ins.left || 0) + room.left}px`);
    if (week) {
      renderWeek(el, data, now, make, f);
      if (el.clientHeight) markClipped(el);
    } else {
      el.style.removeProperty('--days');
      renderAgenda(el, data, now, make, f);
      fitAgenda(el);
      if (el.clientHeight) markClipped(el);
    }
  }

  // ---- In the wallpaper window ----------------------------------------------------

  let current = null;
  let timer = null;
  let pausedCheck = () => false;

  function draw() {
    const el = typeof document !== 'undefined' && document.getElementById('calendar');
    if (!el) return;
    if (!current) { el.hidden = true; el.replaceChildren(); return; }
    el.hidden = false; // on screen first, so the bar can measure what fits
    renderCard(el, current);
  }

  /** Shows the calendar with new data (null hides it). Redraws every 30 seconds for the "now" line and "In 5 min". */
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
    formats,
    weekDays,
    layoutAllDay,
    layoutTimed,
    hourRange,
    hourOf,
    zoneLabel,
    textOn,
    iconRoom,
    detailEvents,
    detailLabel,
    noteLines,
    shortUrl,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DriftwallCalendar = api;
})(typeof window !== 'undefined' ? window : globalThis);
