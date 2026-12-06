/*
 * Driftwall - Windows personalization app
 * Copyright (c) 2026 William (William20100221). Licensed under the MIT License.
 *
 * settings.js - a tiny JSON settings store.
 *
 * Settings live in %APPDATA%\Driftwall\settings.json. Writes go to a temporary
 * file first and are then renamed into place, so a crash can never leave a
 * half-written file. API keys are NOT stored here (see secrets.js).
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const DEFAULTS = Object.freeze({
  version: 1,
  appearance: { theme: 'system', accent: 'indigo' }, // theme: system | light | dark
  general: { launchAtLogin: false, startMinimized: true, closeToTray: true, restoreOnStart: true },
  static: { currentItemId: null, fit: 'fill', fitChosen: false }, // fitChosen: you picked a fit in Driftwall (else it follows Windows)
  live: {
    currentItemId: null,
    muted: true,
    volume: 0.5,
    speed: 1,
    fit: 'cover', // cover | contain | stretch
    motion: 'drift', // for still images and GIFs: none | drift | zoom | breathe
    fps: 30, // frame cap for animated scenes
    pauseOnFullscreen: true,
    pauseOnMaximized: false, // also pause when an app is maximised on that monitor
    pauseOnBattery: true,
    mouseEffects: false, // wallpapers move gently with the mouse (parallax)
    allowWebInternet: false, // web wallpapers are offline unless the user allows it
    hostMode: 'auto', // how live windows join the desktop: auto | classic | modern
  },
  // Per-monitor choices: { "<display id>": { itemId, live } }. Monitors not
  // listed show the main wallpaper (static.currentItemId / live.currentItemId).
  displays: {},
  windows: {
    accentMode: 'off', // off | auto (follow the wallpaper) | manual
    accentColor: '#5b5bd6',
    lockScreenSync: false, // also put new still wallpapers on the lock screen
  },
  slideshow: { enabled: false, itemIds: [], intervalMinutes: 30, shuffle: true, lastIndex: -1 },
  schedule: {
    enabled: false,
    dayItemId: null,
    nightItemId: null,
    dayStart: '07:00',
    nightStart: '19:00',
    switchTheme: true, // also flip Windows between light and dark mode
  },
  cursors: { activeSetId: null, size: 32, backup: null },
  // Google Calendar on the desktop. The sign-in and client secret are not
  // stored here: they are encrypted in calendar-secrets.json (see secrets.js).
  calendar: {
    clientId: '', // the "Desktop app" client from Google Cloud (not a secret)
    account: '', // the Google account that is signed in, shown in the app
    showOnDesktop: true,
    layout: 'week', // week: a week view over the whole wallpaper | agenda: a small bar in a corner
    weekMode: 'week', // week: this week (Google's first day of the week) | rolling: today and the next 6 days
    iconRoom: 'top', // room left free for desktop icons: none | top | left
    iconRows: 2, // how many rows (top) or columns (left) of icons
    position: 'top-right', // the bar's corner: top-right | top-left | bottom-right | bottom-left
    displays: 'primary', // primary | all
    daysAhead: 7, // how far ahead the bar looks
    size: 'medium', // small | medium | large
    showTitles: true, // off shows "Busy" instead of event names (for screen sharing)
    showDetails: true, // the notes of the event on now and the next one (week view panel, under events in the bar)
    choices: {}, // calendar id -> shown or not; calendars not listed follow Google
  },
  ai: {
    provider: 'openai', // openai | gemini | compatible
    openaiModel: 'gpt-image-1',
    geminiModel: 'gemini-2.5-flash-image',
    compatibleBaseUrl: '',
    compatibleModel: '',
    quality: 'medium',
    history: [], // last 20 prompts: { kind, templateId, subject, prompt, at }
  },
  onboarded: false,
});

/**
 * Reads a JSON file. A missing file gives `fallback`. A damaged one is kept
 * as "<name>.broken" (so nothing the user had is lost for good, e.g. the
 * cursor backup) before we start again with `fallback`.
 */
function readJsonFile(file, fallback = {}) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return fallback; // first run
  }
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' ? value : fallback;
  } catch {
    try { fs.copyFileSync(file, `${file}.broken`); } catch { /* best effort */ }
    return fallback;
  }
}

/** Deep-merges saved values over defaults, so new settings get sane values. */
function mergeDefaults(defaults, saved) {
  if (Array.isArray(defaults)) return Array.isArray(saved) ? saved : [...defaults];
  if (defaults === null || typeof defaults !== 'object') return saved === undefined ? defaults : saved;
  const out = {};
  const src = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  for (const key of Object.keys(defaults)) out[key] = mergeDefaults(defaults[key], src[key]);
  // Keep unknown keys too (e.g. written by a newer version).
  for (const key of Object.keys(src)) if (!(key in out)) out[key] = src[key];
  return out;
}

class SettingsStore {
  constructor(dir) {
    this.file = path.join(dir, 'settings.json');
    fs.mkdirSync(dir, { recursive: true });
    this.data = mergeDefaults(DEFAULTS, readJsonFile(this.file, {}));
    this.saveTimer = null;
  }

  get() {
    return this.data;
  }

  /**
   * Updates one section, e.g. update('live', { muted: false }).
   * Returns the whole settings object.
   */
  update(section, patch) {
    if (!(section in DEFAULTS)) throw new Error(`Unknown settings section: ${section}`);
    const current = this.data[section];
    this.data[section] = current && typeof current === 'object' && !Array.isArray(current)
      ? { ...current, ...patch }
      : patch;
    this.scheduleSave();
    return this.data;
  }

  /** Replaces a whole section (used when keys must be removed). */
  set(section, value) {
    if (!(section in DEFAULTS)) throw new Error(`Unknown settings section: ${section}`);
    this.data[section] = value;
    this.scheduleSave();
    return this.data;
  }

  scheduleSave() {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      // A full disk or a locked file must not crash the app; we try again on the next change.
      try { this.saveNow(); } catch (err) { this.saveError = err; }
    }, 150);
  }

  saveNow() {
    clearTimeout(this.saveTimer);
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.file);
  }
}

module.exports = { SettingsStore, DEFAULTS, mergeDefaults, readJsonFile };
