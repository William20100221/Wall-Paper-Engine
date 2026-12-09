/*
 * Driftwall - Windows personalization app
 * Copyright (c) 2026 William (William20100221). Licensed under the MIT License.
 *
 * live.js - runs live (moving) wallpapers.
 *
 * A live wallpaper is a frameless Electron window per monitor that plays a
 * video, a GIF, an image with a slow motion effect, a web page or one of the
 * built-in animated scenes. Each window is moved behind the desktop icons with
 * desktop-host.js. Every monitor can show something different.
 *
 * This module also handles automatic pausing (full-screen or maximised apps,
 * battery power, locked screen), the mouse parallax effect, error reports from
 * the wallpaper page, and recovers when Explorer restarts.
 *
 * The same windows show the Google Calendar card. A monitor with a still
 * picture gets a window too while the calendar is on (see plan.js); such
 * "still" windows don't count as a live wallpaper anywhere in the app.
 */
'use strict';

const path = require('node:path');
const { BrowserWindow, screen, powerMonitor, ipcMain, session } = require('electron');
const win32 = require('./native/win32');
const desktopHost = require('./native/desktop-host');
const wallpaper = require('./wallpaper');

const WATCH_INTERVAL_MS = 2000;
const POINTER_INTERVAL_MS = 33; // about 30 updates per second
/** All live windows share one private, in-memory browser session. */
const LIVE_PARTITION = 'driftwall-live';
const IGNORED_FOREGROUND_CLASSES = new Set([
  'Progman', 'WorkerW', 'Shell_TrayWnd', 'Shell_SecondaryTrayWnd', 'Windows.UI.Core.CoreWindow', 'XamlExplorerHostIslandWindow',
]);

/**
 * Locks down the live wallpaper session: web wallpapers can't reach the
 * internet (unless the user allows it) and can't ask for the camera,
 * microphone, location or notifications.
 *
 * The app's own window gets the same internet rule, because its library
 * shows small previews of web wallpapers. Driftwall's pages never need the
 * internet themselves: AI requests are made by the main process.
 */
function setupLiveSession(getSettings) {
  const filter = { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] };
  const block = (_details, callback) => callback({ cancel: !getSettings().live.allowWebInternet });
  const ses = session.fromPartition(LIVE_PARTITION);
  ses.webRequest.onBeforeRequest(filter, block);
  ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  ses.setPermissionCheckHandler(() => false);
  session.defaultSession.webRequest.onBeforeRequest(filter, block);
  return ses;
}

function sameBounds(a, b) {
  return a && b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

class LiveWallpaperManager {
  /**
   * @param {object} opts
   * @param {() => object} opts.getSettings returns the current settings object
   * @param {() => {defaultItem: object|null, byDisplay: Map<number, object>, overlayDisplays?: Set<number>}} opts.getPlan
   *   which item each monitor should show live (monitors left out show a still picture),
   *   and which monitors show the calendar card
   * @param {(state: object) => void} opts.onStateChange called whenever status changes
   * @param {(msg: string) => void} [opts.log]
   */
  constructor({ getSettings, getPlan, onStateChange, log }) {
    this.getSettings = getSettings;
    this.getPlan = getPlan;
    this.onStateChange = onStateChange || (() => {});
    this.log = log || (() => {});
    /** @type {Map<number, {win: BrowserWindow, item: object, bounds: object, overlay: boolean, lastPointer?: string}>} */
    this.windows = new Map();
    this.calendar = null; // what the calendar card shows (see calendar/service.js)
    this.defaultItem = null;
    this.userPaused = false;
    this.globalPauseReason = null; // 'battery' | 'locked' | null
    this.coveredDisplayId = null; // monitor with a full-screen / maximised app on it
    this.autoPauseReason = null; // what the UI shows
    this.hostMode = null;
    this.lastError = null;
    this.desktopSig = 0;
    this.timer = null;
    this.pointerTimer = null;
    this.locked = false;
    this.queue = Promise.resolve();
    this.crashes = [];

    // Rebuild windows when monitors are plugged in/out or resized.
    // display-metrics-changed also fires for small things (like the taskbar
    // auto-hiding), so we wait a moment and only rebuild if bounds changed.
    this.layoutSig = '';
    let debounce = null;
    const rebuild = () => {
      clearTimeout(debounce);
      debounce = setTimeout(() => {
        if (this.displayLayoutSignature() !== this.layoutSig) this.sync().catch((e) => this.log(`live rebuild: ${e.message}`));
      }, 800);
    };
    screen.on('display-added', rebuild);
    screen.on('display-removed', rebuild);
    screen.on('display-metrics-changed', rebuild);
    powerMonitor.on('lock-screen', () => { this.locked = true; this.evaluatePause(); });
    powerMonitor.on('unlock-screen', () => { this.locked = false; this.evaluatePause(); });
    powerMonitor.on('on-battery', () => this.evaluatePause());
    powerMonitor.on('on-ac', () => this.evaluatePause());

    // The wallpaper page reports problems (for example a video it can't play).
    ipcMain.on('live:report', (event, report) => {
      const entry = [...this.windows.values()].find((e) => !e.win.isDestroyed() && e.win.webContents === event.sender);
      if (!entry || !report || report.type !== 'error') return;
      const message = String(report.message || 'The live wallpaper could not be shown.').slice(0, 300);
      this.lastError = `${entry.item.name}: ${message}`;
      this.log(`live page error: ${this.lastError}`);
      this.emit();
    });
  }

  /** Windows playing a live wallpaper (not the still pictures behind the calendar). */
  liveEntries() {
    return [...this.windows.entries()].filter(([, e]) => !e.item.still);
  }

  /** Public status shown in the UI. */
  get state() {
    const live = this.liveEntries();
    const screens = live.map(([displayId, e]) => ({
      displayId: String(displayId), itemId: e.item.id, name: e.item.name, paused: this.isPausedFor(displayId),
    }));
    return {
      running: live.length > 0,
      item: this.defaultItem || (live.length ? live[0][1].item : null),
      screens,
      paused: this.isPaused(),
      userPaused: this.userPaused,
      autoPauseReason: this.autoPauseReason,
      hostMode: this.hostMode,
      error: this.lastError,
      monitors: live.length,
      calendarMonitors: [...this.windows.values()].filter((e) => e.overlay).length,
    };
  }

  isPausedFor(displayId) {
    return this.userPaused || Boolean(this.globalPauseReason) || this.coveredDisplayId === displayId;
  }

  /** True when every live window is paused. */
  isPaused() {
    const live = this.liveEntries();
    if (!live.length) return this.userPaused || Boolean(this.globalPauseReason);
    return live.every(([id]) => this.isPausedFor(id));
  }

  /**
   * Makes the live windows match what each monitor should show. Calls are
   * queued so plugging in a monitor while switching wallpapers can't clash.
   * @param {{restart?: boolean, skipRefresh?: boolean}} [opts]
   *   restart: re-create every window (after Explorer restarts, or on request)
   */
  sync(opts = {}) {
    const run = this.queue.then(() => this.syncNow(opts));
    this.queue = run.catch(() => {});
    return run;
  }

  async syncNow({ restart = false, skipRefresh = false } = {}) {
    const { defaultItem, byDisplay, overlayDisplays = new Set() } = this.getPlan();
    this.defaultItem = defaultItem || null;
    const hadWindows = this.windows.size > 0;
    const wanted = new Map();
    for (const display of screen.getAllDisplays()) {
      const item = byDisplay.get(display.id);
      if (item) wanted.set(display.id, { item, display });
    }

    // Close windows that are no longer wanted or show something else.
    let closedSome = false;
    for (const [id, entry] of this.windows) {
      const want = wanted.get(id);
      if (restart || !want || entry.win.isDestroyed() || want.item.id !== entry.item.id || !sameBounds(want.display.bounds, entry.bounds)) {
        if (!entry.win.isDestroyed()) entry.win.destroy();
        this.windows.delete(id);
        closedSome = true;
      }
    }

    // Windows that stay: show or hide the calendar card if that changed.
    for (const [id, entry] of this.windows) {
      const overlay = overlayDisplays.has(id);
      if (overlay !== entry.overlay) {
        entry.overlay = overlay;
        this.sendCalendar(id, entry);
      }
    }

    // A restart you asked for, or another wallpaper, gets a fresh start: earlier
    // crashes only count against the same wallpaper.
    const itemKey = [...wanted.values()].map((w) => w.item.id).join('|');
    if (restart || itemKey !== this.crashItemKey) this.crashes = [];
    this.crashItemKey = itemKey;

    const errors = [];
    for (const [id, want] of wanted) {
      if (this.windows.has(id)) continue;
      try {
        await this.createWindowFor(want.display, want.item, overlayDisplays.has(id));
      } catch (err) {
        errors.push(err);
        this.log(`live window for display ${id}: ${err.stack || err.message}`);
      }
    }

    this.lastError = errors.length ? errors[0].message : null;
    this.layoutSig = this.displayLayoutSignature();
    if (this.windows.size) {
      this.desktopSig = desktopHost.desktopSignature();
      this.startWatching();
    } else {
      this.stopTimers();
      this.autoPauseReason = null;
    }
    // Repaint the desktop where a live window closed, so no frozen frame stays.
    if (closedSome && hadWindows && !skipRefresh) {
      try { wallpaper.refreshDesktop(); } catch { /* ignore */ }
    }
    this.evaluatePause(true);
    this.updatePointerTimer();
    this.emit();
    if (errors.length && wanted.size && !this.windows.size) throw errors[0];
  }

  async createWindowFor(display, item, overlay = false) {
    const settings = this.getSettings();
    const win = new BrowserWindow({
      show: false,
      frame: false,
      resizable: false,
      movable: false,
      focusable: false,
      skipTaskbar: true,
      hasShadow: false,
      backgroundColor: '#000000',
      x: display.bounds.x,
      y: display.bounds.y,
      width: display.bounds.width,
      height: display.bounds.height,
      webPreferences: {
        preload: path.join(__dirname, '..', 'preload', 'live-preload.js'),
        partition: LIVE_PARTITION,
        contextIsolation: true,
        sandbox: true,
        // Keep animating even though Chromium thinks the window is "hidden"
        // behind other apps; we pause ourselves when it makes sense.
        backgroundThrottling: false,
      },
    });
    try {
      win.setMenu(null);
      win.webContents.setAudioMuted(Boolean(settings.live.muted));
      // Web wallpapers can't open pop-ups or navigate the wallpaper window away.
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      win.webContents.on('will-navigate', (e) => e.preventDefault());
      win.webContents.on('render-process-gone', (_e, details) => this.onCrash(display.id, details, win));
      await win.loadFile(path.join(__dirname, '..', 'live', 'live.html'));
      win.webContents.send('live:command', { type: 'load', item, options: this.playbackOptions() });

      if (win32.available) {
        // Show first so Chromium starts painting, then move it into the desktop.
        win.showInactive();
        const hwnd = win32.hwndFromBuffer(win.getNativeWindowHandle());
        // Electron works in DIPs (scaled pixels); Windows wants physical pixels.
        const physical = screen.dipToScreenRect(null, display.bounds);
        this.hostMode = this.attach(hwnd, physical);
      } else {
        // Not on Windows (e.g. development on Linux): just show a normal window.
        win.showInactive();
        this.hostMode = 'preview-window';
      }
    } catch (err) {
      if (!win.isDestroyed()) win.destroy();
      throw err;
    }
    const entry = { win, item, bounds: { ...display.bounds }, overlay };
    this.windows.set(display.id, entry);
    if (overlay) this.sendCalendar(display.id, entry);
    if (this.isPausedFor(display.id)) win.webContents.send('live:command', { type: 'pause' });
  }

  /** New calendar data: update the card on every monitor that shows it. */
  setCalendar(data) {
    this.calendar = data || null;
    for (const [id, entry] of this.windows) if (entry.overlay) this.sendCalendar(id, entry);
  }

  sendCalendar(displayId, entry) {
    if (entry.win.isDestroyed()) return;
    const data = entry.overlay && this.calendar ? { ...this.calendar, insets: this.insetsFor(displayId) } : null;
    entry.win.webContents.send('live:command', { type: 'calendar', data });
  }

  /**
   * How much of the monitor's edges the taskbar covers, so the calendar card
   * is never hidden behind it.
   */
  insetsFor(displayId) {
    const d = screen.getAllDisplays().find((x) => x.id === displayId);
    if (!d) return { top: 0, right: 0, bottom: 0, left: 0 };
    const b = d.bounds;
    const w = d.workArea || b;
    return {
      top: Math.max(0, w.y - b.y),
      left: Math.max(0, w.x - b.x),
      bottom: Math.max(0, b.y + b.height - (w.y + w.height)),
      right: Math.max(0, b.x + b.width - (w.x + w.width)),
    };
  }

  /**
   * Puts a window behind the desktop icons. In "auto" mode, if the first
   * method Windows offers fails, the other one is tried before giving up.
   */
  attach(hwnd, physical) {
    const preferred = this.getSettings().live.hostMode || 'auto';
    try {
      return desktopHost.attachToDesktop(hwnd, physical, preferred);
    } catch (err) {
      if (preferred !== 'auto') throw err;
      const other = /classic/.test(err.message) ? 'modern' : 'classic';
      this.log(`attach failed (${err.message}); trying the ${other} method`);
      return desktopHost.attachToDesktop(hwnd, physical, other);
    }
  }

  /** A wallpaper page crashed: bring it back, unless it keeps crashing. */
  onCrash(displayId, details, win) {
    if (details && details.reason === 'clean-exit') return;
    const entry = this.windows.get(displayId);
    // A window that was already replaced (a new wallpaper on that monitor) is
    // not a crash of the one showing now: leave the new window alone.
    if (win && (!entry || entry.win !== win)) return;
    this.log(`live window crashed on display ${displayId}: ${details && details.reason}`);
    if (entry && !entry.win.isDestroyed()) entry.win.destroy();
    this.windows.delete(displayId);
    const now = Date.now();
    this.crashes = this.crashes.filter((t) => now - t < 60000);
    this.crashes.push(now);
    if (this.crashes.length > 3) {
      this.lastError = 'The live wallpaper keeps stopping unexpectedly, so Driftwall paused trying. Try another wallpaper or restart it from Settings > Troubleshooting.';
      this.emit();
      return;
    }
    setTimeout(() => this.sync().catch(() => {}), 1500);
  }

  /** A string describing every monitor's position, size and scale. */
  displayLayoutSignature() {
    return screen.getAllDisplays()
      .map((d) => `${d.id}:${d.bounds.x},${d.bounds.y},${d.bounds.width}x${d.bounds.height}@${d.scaleFactor}`)
      .join('|');
  }

  playbackOptions() {
    const live = this.getSettings().live;
    return {
      muted: live.muted,
      volume: live.volume,
      speed: live.speed,
      fit: live.fit,
      motion: live.motion,
      fps: live.fps,
      mouseEffects: live.mouseEffects,
    };
  }

  /** Sends updated playback options (volume, speed, fit...) to every window. */
  applyOptions() {
    const opts = this.playbackOptions();
    for (const { win } of this.windows.values()) {
      if (win.isDestroyed()) continue;
      win.webContents.setAudioMuted(Boolean(opts.muted));
      win.webContents.send('live:command', { type: 'options', options: opts });
    }
    this.updatePointerTimer();
  }

  setUserPaused(paused) {
    this.userPaused = Boolean(paused);
    this.sendPlayState();
    this.emit();
  }

  /** Decides whether to auto-pause, based on the user's settings. */
  evaluatePause(force = false) {
    const live = this.getSettings().live;
    let globalReason = null;
    if (this.locked) globalReason = 'locked';
    else if (live.pauseOnBattery && powerMonitor.isOnBatteryPower()) globalReason = 'battery';
    const covered = this.windows.size && (live.pauseOnFullscreen || live.pauseOnMaximized) ? this.coveringApp(live) : null;
    const coveredId = covered && this.windows.has(covered.displayId) ? covered.displayId : null;
    const reason = globalReason || (coveredId !== null ? covered.reason : null);
    const changed = reason !== this.autoPauseReason || coveredId !== this.coveredDisplayId || globalReason !== this.globalPauseReason;
    this.globalPauseReason = globalReason;
    this.coveredDisplayId = coveredId;
    this.autoPauseReason = reason;
    if (changed || force) {
      this.sendPlayState();
      if (changed) this.emit();
    }
  }

  /**
   * Finds an app that hides the wallpaper: full screen (games, videos,
   * slides) or, if the user wants, simply maximised.
   * @returns {{displayId: number, reason: 'fullscreen'|'maximized'}|null}
   */
  coveringApp(live) {
    if (!win32.available) return null;
    try {
      const fg = win32.GetForegroundWindow();
      if (!fg) return null;
      if (IGNORED_FOREGROUND_CLASSES.has(win32.GetClassName(fg))) return null;
      const r = win32.GetWindowRect(fg);
      if (!r) return null;
      const rect = screen.screenToDipRect(null, { x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top });
      const display = screen.getDisplayMatching(rect);
      const b = display.bounds;
      const fullscreen = rect.x <= b.x + 1 && rect.y <= b.y + 1 &&
        rect.x + rect.width >= b.x + b.width - 1 && rect.y + rect.height >= b.y + b.height - 1;
      if (live.pauseOnFullscreen && fullscreen) return { displayId: display.id, reason: 'fullscreen' };
      if (live.pauseOnMaximized && win32.IsZoomed(fg)) return { displayId: display.id, reason: 'maximized' };
      return null;
    } catch {
      return null;
    }
  }

  sendPlayState() {
    for (const [id, { win }] of this.windows) {
      if (!win.isDestroyed()) win.webContents.send('live:command', { type: this.isPausedFor(id) ? 'pause' : 'play' });
    }
  }

  /** Polls for full-screen apps and Explorer restarts while a wallpaper runs. */
  startWatching() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      if (!this.windows.size) return;
      // Windows closed a live window itself (for example when Explorer rebuilt
      // the desktop layer): put it back.
      if ([...this.windows.values()].some((e) => e.win.isDestroyed())) {
        this.sync().catch((e) => this.log(`live window lost: ${e.message}`));
        return;
      }
      this.evaluatePause();
      const sig = desktopHost.desktopSignature();
      if (sig && this.desktopSig && sig !== this.desktopSig) {
        // Explorer restarted, so our windows lost their parent. Re-create them.
        this.desktopSig = sig;
        this.sync({ restart: true }).catch((e) => this.log(`explorer restart: ${e.message}`));
      }
    }, WATCH_INTERVAL_MS);
  }

  /** Mouse parallax: tells each window where the pointer is, about 30 times a second. */
  updatePointerTimer() {
    const wanted = this.liveEntries().length > 0 && this.getSettings().live.mouseEffects;
    if (wanted && !this.pointerTimer) {
      this.pointerTimer = setInterval(() => this.sendPointer(), POINTER_INTERVAL_MS);
    } else if (!wanted && this.pointerTimer) {
      clearInterval(this.pointerTimer);
      this.pointerTimer = null;
    }
  }

  sendPointer() {
    let p;
    try { p = screen.getCursorScreenPoint(); } catch { return; }
    for (const [id, entry] of this.windows) {
      if (entry.win.isDestroyed() || entry.item.still || this.isPausedFor(id)) continue;
      const b = entry.bounds;
      // 0..1 across this monitor; a little beyond when the mouse is on another one.
      const x = Math.max(-0.5, Math.min(1.5, (p.x - b.x) / b.width));
      const y = Math.max(-0.5, Math.min(1.5, (p.y - b.y) / b.height));
      const key = `${x.toFixed(3)},${y.toFixed(3)}`;
      if (key === entry.lastPointer) continue;
      entry.lastPointer = key;
      entry.win.webContents.send('live:command', { type: 'pointer', x, y });
    }
  }

  stopTimers() {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    if (this.pointerTimer) { clearInterval(this.pointerTimer); this.pointerTimer = null; }
  }

  /** Closes every live window right away (used when quitting). */
  shutdown() {
    const hadWindows = this.windows.size > 0;
    for (const { win } of this.windows.values()) if (!win.isDestroyed()) win.destroy();
    this.windows.clear();
    this.stopTimers();
    if (hadWindows) {
      try { wallpaper.refreshDesktop(); } catch { /* ignore */ }
    }
  }

  emit() {
    this.onStateChange(this.state);
  }
}

module.exports = { LiveWallpaperManager, setupLiveSession, LIVE_PARTITION };
