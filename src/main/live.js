/*
 * Driftwall - Windows personalization app
 * Copyright (c) 2026 William (William20100221). Licensed under the MIT License.
 *
 * live.js - runs live (moving) wallpapers.
 *
 * A live wallpaper is a frameless Electron window per monitor that plays a
 * video, a GIF, an image with a slow motion effect, or one of the built-in
 * animated scenes. Each window is moved behind the desktop icons with
 * desktop-host.js. This module also handles automatic pausing (fullscreen
 * apps, battery power, locked screen) and recovers when Explorer restarts.
 */
'use strict';

const path = require('node:path');
const { BrowserWindow, screen, powerMonitor } = require('electron');
const win32 = require('./native/win32');
const desktopHost = require('./native/desktop-host');
const wallpaper = require('./wallpaper');

const WATCH_INTERVAL_MS = 2000;
const IGNORED_FOREGROUND_CLASSES = new Set([
  'Progman', 'WorkerW', 'Shell_TrayWnd', 'Shell_SecondaryTrayWnd', 'Windows.UI.Core.CoreWindow', 'XamlExplorerHostIslandWindow',
]);

class LiveWallpaperManager {
  /**
   * @param {object} opts
   * @param {() => object} opts.getSettings returns the current settings object
   * @param {(state: object) => void} opts.onStateChange called whenever status changes
   */
  constructor({ getSettings, onStateChange }) {
    this.getSettings = getSettings;
    this.onStateChange = onStateChange || (() => {});
    /** @type {Map<number, BrowserWindow>} display id -> window */
    this.windows = new Map();
    this.item = null; // the library item currently shown
    this.userPaused = false;
    this.autoPauseReason = null; // 'fullscreen' | 'battery' | 'locked' | null
    this.hostMode = null;
    this.lastError = null;
    this.desktopSig = 0;
    this.timer = null;
    this.locked = false;

    // Rebuild windows when monitors are plugged in/out or resized.
    // display-metrics-changed also fires for small things (like the taskbar
    // auto-hiding), so we wait a moment and only rebuild if bounds changed.
    this.layoutSig = '';
    let debounce = null;
    const rebuild = () => {
      clearTimeout(debounce);
      debounce = setTimeout(() => {
        if (this.item && this.displayLayoutSignature() !== this.layoutSig) this.start(this.item).catch(() => {});
      }, 800);
    };
    screen.on('display-added', rebuild);
    screen.on('display-removed', rebuild);
    screen.on('display-metrics-changed', rebuild);
    powerMonitor.on('lock-screen', () => { this.locked = true; this.evaluatePause(); });
    powerMonitor.on('unlock-screen', () => { this.locked = false; this.evaluatePause(); });
    powerMonitor.on('on-battery', () => this.evaluatePause());
    powerMonitor.on('on-ac', () => this.evaluatePause());
  }

  /** Public status shown in the UI. */
  get state() {
    return {
      running: this.windows.size > 0,
      item: this.item,
      paused: this.isPaused(),
      userPaused: this.userPaused,
      autoPauseReason: this.autoPauseReason,
      hostMode: this.hostMode,
      error: this.lastError,
      monitors: this.windows.size,
    };
  }

  isPaused() {
    return this.userPaused || Boolean(this.autoPauseReason);
  }

  /** Starts (or switches to) a live wallpaper on every monitor. */
  async start(item) {
    this.stopWindows();
    this.item = item;
    this.lastError = null;
    try {
      for (const display of screen.getAllDisplays()) {
        await this.createWindowFor(display, item);
      }
      this.desktopSig = desktopHost.desktopSignature();
      this.layoutSig = this.displayLayoutSignature();
      this.startWatching();
      this.evaluatePause();
    } catch (err) {
      this.lastError = err.message;
      this.stopWindows();
      this.item = null;
      this.emit();
      throw err;
    }
    this.emit();
  }

  async createWindowFor(display, item) {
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
        contextIsolation: true,
        sandbox: true,
        // Keep animating even though Chromium thinks the window is "hidden"
        // behind other apps; we pause ourselves when it makes sense.
        backgroundThrottling: false,
      },
    });
    win.setMenu(null);
    win.webContents.setAudioMuted(Boolean(settings.live.muted));
    await win.loadFile(path.join(__dirname, '..', 'live', 'live.html'));
    win.webContents.send('live:command', { type: 'load', item, options: this.playbackOptions() });

    if (win32.available) {
      // Show first so Chromium starts painting, then move it into the desktop.
      win.showInactive();
      const hwnd = win32.hwndFromBuffer(win.getNativeWindowHandle());
      // Electron works in DIPs (scaled pixels); Windows wants physical pixels.
      const physical = screen.dipToScreenRect(null, display.bounds);
      this.hostMode = desktopHost.attachToDesktop(hwnd, physical);
    } else {
      // Not on Windows (e.g. development on Linux): just show a normal window.
      win.showInactive();
      this.hostMode = 'preview-window';
    }
    this.windows.set(display.id, win);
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
    };
  }

  /** Sends updated playback options (volume, speed, fit...) to every window. */
  applyOptions() {
    const opts = this.playbackOptions();
    for (const win of this.windows.values()) {
      if (win.isDestroyed()) continue;
      win.webContents.setAudioMuted(Boolean(opts.muted));
      win.webContents.send('live:command', { type: 'options', options: opts });
    }
  }

  setUserPaused(paused) {
    this.userPaused = Boolean(paused);
    this.sendPlayState();
    this.emit();
  }

  /** Decides whether to auto-pause, based on the user's settings. */
  evaluatePause() {
    const live = this.getSettings().live;
    let reason = null;
    if (this.locked) reason = 'locked';
    else if (live.pauseOnBattery && powerMonitor.isOnBatteryPower()) reason = 'battery';
    else if (live.pauseOnFullscreen && this.foregroundIsFullscreen()) reason = 'fullscreen';
    if (reason !== this.autoPauseReason) {
      this.autoPauseReason = reason;
      this.sendPlayState();
      this.emit();
    }
  }

  /** True when the active window covers its whole monitor (games, videos, slides). */
  foregroundIsFullscreen() {
    if (!win32.available) return false;
    try {
      const fg = win32.GetForegroundWindow();
      if (!fg) return false;
      if (IGNORED_FOREGROUND_CLASSES.has(win32.GetClassName(fg))) return false;
      const r = win32.GetWindowRect(fg);
      if (!r) return false;
      const rect = screen.screenToDipRect(null, { x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top });
      const b = screen.getDisplayMatching(rect).bounds;
      return rect.x <= b.x + 1 && rect.y <= b.y + 1 &&
        rect.x + rect.width >= b.x + b.width - 1 && rect.y + rect.height >= b.y + b.height - 1;
    } catch {
      return false;
    }
  }

  sendPlayState() {
    const paused = this.isPaused();
    for (const win of this.windows.values()) {
      if (!win.isDestroyed()) win.webContents.send('live:command', { type: paused ? 'pause' : 'play' });
    }
  }

  /** Polls for fullscreen apps and Explorer restarts while a wallpaper runs. */
  startWatching() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      if (!this.windows.size) return;
      this.evaluatePause();
      const sig = desktopHost.desktopSignature();
      if (sig && this.desktopSig && sig !== this.desktopSig && this.item) {
        // Explorer restarted, so our windows lost their parent. Re-create them.
        this.start(this.item).catch(() => {});
      }
    }, WATCH_INTERVAL_MS);
  }

  stopWindows() {
    for (const win of this.windows.values()) {
      if (!win.isDestroyed()) win.destroy();
    }
    this.windows.clear();
  }

  /** Stops the live wallpaper and restores the normal (static) desktop. */
  stop() {
    const wasRunning = this.windows.size > 0;
    this.stopWindows();
    this.item = null;
    this.autoPauseReason = null;
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    if (wasRunning) {
      try { wallpaper.refreshDesktop(); } catch { /* ignore */ }
    }
    this.emit();
  }

  emit() {
    this.onStateChange(this.state);
  }
}

module.exports = { LiveWallpaperManager };
