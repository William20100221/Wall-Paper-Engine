/*
 * Driftwall - tests for the week view and the "look like Windows" helpers.
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const cal = require('../src/live/calendar.js');
const wallpaper = require('../src/main/wallpaper');
const desktopWallpaper = require('../src/main/native/desktop-wallpaper');

const day = (d, h = 0, m = 0) => new Date(2026, 11, d, h, m).getTime(); // December 2026
const NOW = day(2, 12, 34); // Wednesday 2 December, 12:34
const ev = (title, start, end, extra = {}) => ({ title, start, end, allDay: false, color: '#039be5', ...extra });

test('week: the days follow Google Calendar\'s first day of the week', () => {
  const sunday = cal.weekDays(NOW, { mode: 'week', weekStart: 0 });
  assert.equal(sunday.length, 7);
  assert.equal(sunday[0], new Date(2026, 10, 29).getTime(), 'Sun 29 Nov');
  assert.equal(sunday[6], day(5));
  const monday = cal.weekDays(NOW, { mode: 'week', weekStart: 1 });
  assert.equal(monday[0], new Date(2026, 10, 30).getTime());
  assert.equal(monday[6], day(6));
  const rolling = cal.weekDays(NOW, { mode: 'rolling' });
  assert.equal(rolling[0], day(2), 'today first');
  assert.equal(rolling[6], day(8));
  // "Hide weekends" in Google Calendar: 5 days, but never hides today.
  assert.equal(cal.weekDays(NOW, { weekStart: 1, hideWeekends: true }).length, 5);
  assert.ok(cal.weekDays(day(5, 10), { weekStart: 1, hideWeekends: true }).includes(day(5)), 'Saturday stays when it is today');
});

test('week: all-day events become bars across their days, in lanes that never overlap', () => {
  const days = cal.weekDays(NOW, { weekStart: 0 }); // 29 Nov .. 5 Dec
  const events = [
    { title: 'Trip', start: day(1), end: day(4), allDay: true }, // Tue..Thu
    { title: 'Birthday', start: day(2), end: day(3), allDay: true }, // Wed
    { title: 'Holiday', start: day(5), end: day(6), allDay: true }, // Sat
    { title: 'Long one', start: new Date(2026, 10, 20).getTime(), end: day(1), allDay: true }, // ...Mon 30 Nov
    ev('Conference', day(3, 9), day(4, 17)), // 32 hours: shown with the all-day bars, like Google
    ev('Lunch', day(2, 12), day(2, 13)),
  ];
  const { items, lanes } = cal.layoutAllDay(events, days);
  const by = Object.fromEntries(items.map((i) => [i.e.title, i]));
  assert.deepEqual([by.Trip.from, by.Trip.to], [2, 4]);
  assert.deepEqual([by['Long one'].from, by['Long one'].to], [0, 1], 'started last week: drawn from the first day');
  assert.notEqual(by.Birthday.lane, by.Trip.lane);
  assert.ok(by.Conference, 'events of 24 hours or more go in the all-day row');
  assert.equal(by.Lunch, undefined);
  assert.equal(lanes, 2, 'bars that don\'t overlap share a lane');
});

test('week: events at the same time sit side by side; overnight events are split', () => {
  const days = cal.weekDays(NOW, { weekStart: 0 });
  const events = [
    ev('A', day(2, 13), day(2, 14)),
    ev('B', day(2, 13, 30), day(2, 15)),
    ev('C', day(2, 16), day(2, 17)),
    ev('Night', day(3, 22), day(4, 2)),
    ev('Quick', day(1, 9), day(1, 9, 10)),
    ev('Right after', day(1, 9, 15), day(1, 10)),
  ];
  const perDay = cal.layoutTimed(events, days);
  const wed = Object.fromEntries(perDay[3].map((s) => [s.e.title, s]));
  assert.deepEqual([wed.A.col, wed.A.cols, wed.B.col, wed.B.cols], [0, 2, 1, 2]);
  assert.deepEqual([wed.C.col, wed.C.cols], [0, 1], 'later events use the full width again');
  assert.equal(perDay[4][0].e.title, 'Night');
  assert.equal(perDay[4][0].end, day(4));
  assert.equal(perDay[5][0].start, day(4), 'the rest of the night is on the next day');
  // A 10-minute event still takes room, so a short one right after it doesn't hide under it.
  const tue = Object.fromEntries(perDay[2].map((s) => [s.e.title, s]));
  assert.equal(tue['Right after'].cols, 2);
});

test('week: the hours shown stretch to fit the events and the current time', () => {
  const days = cal.weekDays(NOW, { weekStart: 0 });
  assert.deepEqual(cal.hourRange(cal.layoutTimed([], days), days, NOW), { lo: 8, hi: 18 });
  const early = cal.layoutTimed([ev('Gym', day(1, 6, 30), day(1, 7, 30)), ev('Study', day(3, 20), day(3, 21, 15))], days);
  assert.deepEqual(cal.hourRange(early, days, NOW), { lo: 6, hi: 22 });
  // 23:10 tonight: the "now" line must be visible.
  assert.equal(cal.hourRange(cal.layoutTimed([], days), days, day(2, 23, 10)).hi, 24);
  // Never less than 10 hours, never past midnight.
  const late = cal.layoutTimed([ev('Late', day(2, 22), day(2, 23))], days);
  const r = cal.hourRange(late, days, day(2, 3));
  assert.ok(r.hi <= 24 && r.hi - r.lo >= 10);
  assert.equal(cal.hourOf(day(3), day(2)), 24, 'midnight at the end of the day');
});

test('week: readable text on every Google colour, and room for desktop icons', () => {
  assert.equal(cal.textOn('#f6bf26'), '#1d1d22', 'dark text on banana yellow');
  assert.equal(cal.textOn('#3f51b5'), '#ffffff', 'white text on blueberry');
  assert.equal(cal.textOn('javascript:alert(1)'), '#ffffff', 'bad colours fall back safely');
  assert.deepEqual(cal.iconRoom({ iconRoom: 'top', iconRows: 2 }), { top: 200, left: 0 });
  assert.deepEqual(cal.iconRoom({ iconRoom: 'left', iconRows: 1 }), { top: 0, left: 80 });
  assert.deepEqual(cal.iconRoom({ iconRoom: 'none' }), { top: 0, left: 0 });
  assert.match(cal.zoneLabel(NOW), /^GMT[+-]\d{1,2}(:\d{2})?$/);
});

test('week: 24-hour or 12-hour times follow Google Calendar', () => {
  const t = day(2, 13, 30);
  assert.match(cal.formats({ hour24: true }).time(t), /13[:.]30/);
  assert.match(cal.formats({ hour24: false }).time(t), /1[:.]30/);
  assert.doesNotMatch(cal.formats({ hour24: false }).time(t), /13/);
});

test('windows look: fit and colour are read the way Windows stores them', () => {
  assert.equal(wallpaper.fitFromRegistry('6', '0'), 'fit');
  assert.equal(wallpaper.fitFromRegistry('10', '0'), 'fill');
  assert.equal(wallpaper.fitFromRegistry('0', '1'), 'tile');
  assert.equal(wallpaper.fitFromRegistry('0', '0'), 'center');
  assert.equal(wallpaper.fitFromRegistry('22', '0'), 'span');
  assert.equal(wallpaper.fitFromRegistry('99', '0'), '');
  assert.equal(wallpaper.colorFromRegistry('0 0 0'), '#000000');
  assert.equal(wallpaper.colorFromRegistry('255 128 7'), '#ff8007');
  assert.equal(wallpaper.colorFromRegistry('300 0 0'), '');
  assert.equal(desktopWallpaper.colorRefToHex(0x0000ff), '#ff0000', 'COLORREF is 0x00BBGGRR');
  assert.equal(desktopWallpaper.colorRefToHex(0x123456), '#563412');
});

test('details: what\'s on now and next, with readable notes', () => {
  const events = [
    { title: 'Holiday', start: day(2), end: day(3), allDay: true },
    ev('Study', day(2, 12), day(2, 13), { description: 'x' }),
    ev('Club', day(2, 12, 30), day(2, 14)),
    ev('Dinner', day(2, 18), day(2, 19)),
    ev('Later', day(3, 9), day(3, 10)),
    ev('Earlier', day(2, 8), day(2, 9)),
  ];
  assert.deepEqual(cal.detailEvents(events, NOW).map((e) => e.title), ['Study', 'Club', 'Dinner'], 'on now (2) and next (1); all-day events left out');
  assert.deepEqual(cal.detailEvents(events, day(2, 15)).map((e) => e.title), ['Dinner', 'Later'], 'nothing on: the next two');
  assert.equal(cal.detailLabel(events[1], NOW), 'Now');
  assert.equal(cal.detailLabel(ev('Soon', day(2, 12, 59), day(2, 13, 30)), NOW), 'In 25 min');
  assert.equal(cal.detailLabel(events[3], NOW), 'Later today');
  assert.equal(cal.detailLabel(events[4], NOW), 'Tomorrow');

  const lines = cal.noteLines('Follow the pack:\nhttps://docs.pytorch.org/tutorials/beginner/basics/tensorqs_tutorial.html\n• 20 min: Tensors (see https://example.org/a).\n1. one\n\n\n- two');
  assert.deepEqual(lines.map((l) => l.kind), ['text', 'text', 'item', 'item', 'gap', 'item']);
  assert.deepEqual(lines[1].parts, [{ text: 'docs.pytorch.org/…/tensorqs_tutorial.html', url: true }]);
  assert.deepEqual(lines[2].parts.map((p) => p.text), ['20 min: Tensors (see ', 'example.org/a', ').']);
  assert.equal(cal.shortUrl('https://www.example.com/'), 'example.com');
  assert.equal(cal.shortUrl('not a url'), 'not a url');
});
