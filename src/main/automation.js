/*
 * Driftwall - Windows personalization app
 * Copyright (c) 2026 William (William20100221). Licensed under the MIT License.
 *
 * automation.js - things that happen on their own:
 *  - Slideshow: rotate through chosen wallpapers every N minutes.
 *  - Day & night: one wallpaper by day, another at night, optionally also
 *    switching Windows between light and dark mode.
 */
'use strict';

const TICK_MS = 30 * 1000;

/** "07:30" -> minutes after midnight (450). Invalid input -> null. */
function parseTime(text) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(text || '').trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

/**
 * Is it "night" at `date`, given when day and night start?
 * Handles both normal (07:00 / 19:00) and inverted (19:00 / 07:00) settings.
 */
function isNight(date, dayStart, nightStart) {
  const day = parseTime(dayStart);
  const night = parseTime(nightStart);
  if (day === null || night === null || day === night) return false;
  const now = date.getHours() * 60 + date.getMinutes();
  if (day < night) return now < day || now >= night;
  return now >= night && now < day;
}

/** Picks the next slideshow index (random but never the same one twice). */
function nextSlideIndex(count, lastIndex, shuffle, random = Math.random) {
  if (count <= 0) return -1;
  if (count === 1) return 0;
  if (!shuffle) return (lastIndex + 1) % count;
  let idx = Math.floor(random() * (count - 1));
  if (idx >= lastIndex && lastIndex >= 0) idx += 1;
  return Math.min(idx, count - 1);
}

class Automation {
  /**
   * @param {object} opts
   * @param {() => object} opts.getSettings
   * @param {(section: string, patch: object) => void} opts.updateSettings
   * @param {(id: string) => object|null} opts.getItem
   * @param {(item: object, reason: string) => Promise<void>} opts.applyItem
   * @param {(mode: 'light'|'dark') => Promise<void>} opts.setTheme
   * @param {(msg: string) => void} [opts.log]
   */
  constructor(opts) {
    Object.assign(this, opts);
    this.log = opts.log || (() => {});
    this.timer = null;
    this.lastSlideAt = Date.now();
    this.lastPeriod = null; // 'day' | 'night'
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick().catch((e) => this.log(`automation: ${e.message}`)), TICK_MS);
    this.tick().catch((e) => this.log(`automation: ${e.message}`));
  }

  stop() {
    clearInterval(this.timer);
    this.timer = null;
  }

  /**
   * Call after the user changes automation settings.
   * @param {'slideshow'|'schedule'} [section] what changed (both if left out)
   * @param {object} [patch] the changed values
   */
  reset(section, patch = {}) {
    // Adding a picture to the slideshow must not restart its timer, and
    // slideshow changes must not re-apply the day / night wallpaper.
    if (!section || (section === 'slideshow' && ('enabled' in patch || 'intervalMinutes' in patch))) {
      this.lastSlideAt = Date.now();
    }
    if (!section || section === 'schedule') this.lastPeriod = null;
    this.tick().catch((e) => this.log(`automation: ${e.message}`));
  }

  /**
   * @param {Date} [now]
   * @param {{forceSlide?: boolean}} [opts] forceSlide: show the next slideshow
   *   wallpaper now, even if the slideshow is off or not due yet
   */
  async tick(now = new Date(), { forceSlide = false } = {}) {
    const s = this.getSettings();

    if (s.schedule.enabled) {
      const period = isNight(now, s.schedule.dayStart, s.schedule.nightStart) ? 'night' : 'day';
      if (period !== this.lastPeriod) {
        this.lastPeriod = period;
        const item = this.getItem(period === 'night' ? s.schedule.nightItemId : s.schedule.dayItemId);
        if (item) await this.applyItem(item, `schedule-${period}`);
        if (s.schedule.switchTheme) {
          try { await this.setTheme(period === 'night' ? 'dark' : 'light'); } catch (e) { this.log(e.message); }
        }
      }
    }

    if ((s.slideshow.enabled || forceSlide) && s.slideshow.itemIds.length) {
      const due = forceSlide || now.getTime() - this.lastSlideAt >= Math.max(1, s.slideshow.intervalMinutes) * 60 * 1000;
      if (due) {
        const ids = s.slideshow.itemIds;
        const idx = nextSlideIndex(ids.length, s.slideshow.lastIndex, s.slideshow.shuffle);
        const item = this.getItem(ids[idx]);
        this.lastSlideAt = now.getTime();
        this.updateSettings('slideshow', { lastIndex: idx });
        if (item) await this.applyItem(item, 'slideshow');
      }
    }
  }

  /** Jumps to the next slideshow wallpaper right now (tray menu / button). */
  async nextSlide() {
    if (!this.getSettings().slideshow.itemIds.length) return;
    // The settings are never switched on "for a moment": that could be saved
    // to disk or shown in the window while the wallpaper changes.
    await this.tick(new Date(), { forceSlide: true });
  }
}

module.exports = { Automation, parseTime, isNight, nextSlideIndex };
