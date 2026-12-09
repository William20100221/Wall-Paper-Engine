/*
 * Driftwall - Windows personalization app
 * Copyright (c) 2026 William (William20100221). Licensed under the MIT License.
 *
 * main.js - the app's "main process": creates the window and tray icon, and
 * connects the user interface (renderer) to the features that need Windows
 * access (wallpapers, cursors, theme, AI requests, Google Calendar).
 *
 * The UI never touches the system directly. It calls the functions exposed
 * in src/preload/preload.js, which arrive here as IPC messages.
 */
'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const {
  app, BrowserWindow, ipcMain, dialog, shell, Tray, Menu, nativeTheme, nativeImage, safeStorage, Notification, screen, powerMonitor,
} = require('electron');

const { SettingsStore } = require('./settings');
const { Library, CONVERT_EXT } = require('./library');
const { SecretStore } = require('./secrets');
const { LiveWallpaperManager, setupLiveSession } = require('./live');
const { Automation } = require('./automation');
const wallpaper = require('./wallpaper');
const cursors = require('./cursors');
const theme = require('./theme');
const accent = require('./accent');
const lockscreen = require('./lockscreen');
const mediaHelper = require('./media-helper');
const desktopWallpaper = require('./native/desktop-wallpaper');
const desktopHost = require('./native/desktop-host');
const win32 = require('./native/win32');
const { buildCur, buildAni } = require('./curfile');
const prompts = require('./ai/prompts');
const providers = require('./ai/providers');
const { buildLivePlan } = require('./plan');
const {
  CalendarService, POSITIONS: CALENDAR_POSITIONS, SIZES: CALENDAR_SIZES, LAYOUTS: CALENDAR_LAYOUTS, ICON_ROOM: CALENDAR_ICON_ROOM,
} = require('./calendar/service');

const APP_NAME = 'Driftwall';
const ROOT = path.join(__dirname, '..', '..');
const ASSETS = path.join(ROOT, 'assets');
const LIVE_KINDS = new Set(['video', 'gif', 'scene', 'web']);

// Chromium normally stops painting windows it thinks are covered. Our live
// wallpaper windows sit *behind* everything, so turn that check off.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.setAppUserModelId('io.github.william20100221.driftwall');
app.setName(APP_NAME);

// Only one copy of Driftwall should run; a second launch focuses the first.
// app.quit() only takes effect once Electron is ready, so the second copy must
// also skip its own startup below: otherwise it would start live wallpapers
// and automation, then close them again on the way out (see app.whenReady).
const isFirstInstance = app.requestSingleInstanceLock();
if (!isFirstInstance) {
  app.quit();
}

/** @type {BrowserWindow|null} */
let mainWindow = null;
/** @type {Tray|null} */
let tray = null;
let settings;
let library;
let secrets;
let live;
let automation;
let calendar;
let quitting = false;
let trayHintShown = false;
const aiResults = new Map(); // temporary AI images waiting to be saved
const startHidden = process.argv.includes('--hidden');

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function send(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
}

function logFile() {
  return path.join(app.getPath('userData'), 'driftwall.log');
}

function log(msg) {
  try {
    const file = logFile();
    // Keep the log small: start a fresh one when it passes 1 MB.
    try { if (fs.statSync(file).size > 1024 * 1024) fs.renameSync(file, `${file}.old`); } catch { /* no log yet */ }
    fs.appendFileSync(file, `${new Date().toISOString()} ${msg}\n`);
  } catch { /* logging must never crash the app */ }
}

function broadcastState() {
  send('state:changed', fullState());
  rebuildTrayMenu();
}

function fullState() {
  return {
    platform: process.platform,
    supported: process.platform === 'win32',
    version: app.getVersion(),
    settings: settings.get(),
    library: library.list(),
    live: live.state,
    displays: displayList(),
    diagnostics: {
      windowsBuild: process.platform === 'win32' ? desktopHost.windowsBuild() : null,
      hostMode: live.state.hostMode,
      hostModeSetting: settings.get().live.hostMode,
      logFile: logFile(),
    },
    currentWallpaper: wallpaper.getCurrentWallpaper(),
    secrets: secrets.status(),
    calendar: calendar.publicState(),
    canSaveKeys: secrets.canPersist(),
    providers: providers.PROVIDERS,
    templates: { wallpaper: prompts.WALLPAPER_TEMPLATES, cursor: prompts.CURSOR_TEMPLATES },
    palettes: prompts.PALETTES,
    fitModes: Object.keys(wallpaper.FIT_MODES),
    cursorRoles: cursors.ROLES,
    darkMode: nativeTheme.shouldUseDarkColors,
  };
}

// ---------------------------------------------------------------------------
// Wallpapers on one or all monitors
// ---------------------------------------------------------------------------

/** Monitors, left to right, with what Driftwall shows on each. */
function displayList() {
  const s = settings.get();
  const plan = desktopPlan();
  const primary = screen.getPrimaryDisplay().id;
  return screen.getAllDisplays()
    .slice()
    .sort((a, b) => a.bounds.x - b.bounds.x || a.bounds.y - b.bounds.y)
    .map((d, i) => {
      const shown = plan.screens.find((x) => x.displayId === d.id);
      return {
        id: String(d.id),
        number: i + 1,
        label: d.label || `Display ${i + 1}`,
        primary: d.id === primary,
        resolution: `${Math.round(d.bounds.width * d.scaleFactor)} x ${Math.round(d.bounds.height * d.scaleFactor)}`,
        custom: Boolean(s.displays[String(d.id)]),
        itemId: shown && shown.item ? shown.item.id : null,
        live: Boolean(shown && shown.live),
      };
    });
}

/**
 * What every monitor should show: its own choice if it has one, otherwise
 * the main wallpaper (live if one is set, else the still picture).
 */
function desktopPlan() {
  const s = settings.get();
  const defaultLive = s.live.currentItemId ? library.get(s.live.currentItemId) : null;
  const defaultStill = !defaultLive && s.static.currentItemId ? library.get(s.static.currentItemId) : null;
  const screens = screen.getAllDisplays().map((d) => {
    const own = s.displays[String(d.id)];
    const ownItem = own ? library.get(own.itemId) : null;
    if (ownItem) return { displayId: d.id, item: ownItem, live: Boolean(own.live) };
    if (defaultLive) return { displayId: d.id, item: defaultLive, live: true };
    return { displayId: d.id, item: defaultStill, live: false };
  });
  return { defaultItem: defaultLive, screens };
}

/** The plan in the form the live wallpaper manager wants (see plan.js). */
function livePlan() {
  const plan = desktopPlan();
  return buildLivePlan({
    screens: plan.screens,
    defaultItem: plan.defaultItem,
    overlay: calendarDisplays(),
    // Draw the picture exactly as Windows does: its fit and background colour.
    staticFit: windowsLookNow.fit || settings.get().static.fit,
    background: windowsLookNow.color,
    windowsWallpaper: windowsWallpaperFor,
    spanFor: spanRectFor,
  });
}

/**
 * How Windows draws its wallpaper (Settings > Personalisation > Background):
 * the picture fit and the background colour. Read again every 30 seconds while
 * the calendar is shown over a still picture, so a change there is followed.
 */
let windowsLookNow = { fit: '', color: '' };
async function refreshWindowsLook() {
  windowsLookNow = await wallpaper.windowsLook().catch(() => windowsLookNow);
  // Until you pick a fit in Driftwall, Driftwall uses the one you chose in Windows.
  const s = settings.get().static;
  if (!s.fitChosen && windowsLookNow.fit && wallpaper.FIT_MODES[windowsLookNow.fit] && s.fit !== windowsLookNow.fit) {
    settings.update('static', { fit: windowsLookNow.fit });
  }
  return windowsLookNow;
}

/** For the "span" fit: all monitors together, relative to one monitor (in DIPs). */
function spanRectFor(displayId) {
  const all = screen.getAllDisplays();
  const d = all.find((x) => x.id === displayId);
  if (!d || all.length < 2) return null;
  const left = Math.min(...all.map((x) => x.bounds.x));
  const top = Math.min(...all.map((x) => x.bounds.y));
  const right = Math.max(...all.map((x) => x.bounds.x + x.bounds.width));
  const bottom = Math.max(...all.map((x) => x.bounds.y + x.bounds.height));
  return { left: left - d.bounds.x, top: top - d.bounds.y, width: right - left, height: bottom - top };
}

/** Monitors that show the Google Calendar card. */
function calendarDisplays() {
  if (!calendar || !calendar.wantsOverlay()) return new Set();
  const all = screen.getAllDisplays().map((d) => d.id);
  return new Set(settings.get().calendar.displays === 'all' ? all : [screen.getPrimaryDisplay().id]);
}

/**
 * The picture Windows itself shows on a monitor (when Driftwall has not set
 * one), so the calendar can be drawn over the wallpaper you already have.
 */
function windowsWallpaperFor(displayId) {
  if (!win32.available) return null;
  const candidates = [];
  try {
    const d = findDisplay(displayId);
    const m = d && desktopWallpaper.matchMonitor(desktopWallpaper.listMonitors(), screen.dipToScreenRect(null, d.bounds));
    if (m && m.wallpaper) candidates.push(m.wallpaper);
  } catch { /* older Windows: use the single wallpaper below */ }
  candidates.push(wallpaper.getCurrentWallpaper());
  // Windows keeps its own copy, which still works if the original was moved.
  if (process.env.APPDATA) candidates.push(path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'Themes', 'TranscodedWallpaper'));
  for (const file of candidates) {
    try {
      if (!file) continue;
      const st = fs.statSync(file);
      if (st.isFile() && st.size > 0) return { file, url: pathToFileURL(file).href, mtimeMs: Math.round(st.mtimeMs) };
    } catch { /* not there */ }
  }
  return null;
}

/** Called whenever the calendar changes: update the card and, if needed, the windows. */
let calendarSig = '';
const GOOGLE_CALENDAR_URL = 'https://calendar.google.com/calendar/r/week';
function onCalendarChange() {
  if (!live) return;
  live.setCalendar(calendar.overlayData());
  const sig = [...calendarDisplays()].sort().join(',');
  if (sig !== calendarSig) {
    calendarSig = sig;
    live.sync().catch((e) => log(`calendar windows: ${e.message}`));
  }
  broadcastState();
}

/**
 * While the calendar is drawn over a still picture, notice when that picture
 * changes in Windows Settings (or by Windows Spotlight) and follow it.
 */
let stillSig = '';
function watchStillPictures() {
  setInterval(async () => {
    if (!calendar.wantsOverlay()) { stillSig = ''; return; }
    await refreshWindowsLook().catch((e) => log(`windows look: ${e.message}`));
    const sig = [...livePlan().byDisplay.values()].map((i) => i.id).join('|');
    if (stillSig && sig !== stillSig) live.sync().catch((e) => log(`calendar windows: ${e.message}`));
    stillSig = sig;
  }, 30 * 1000).unref?.();
}

/**
 * Windows can't always show WebP or AVIF pictures as a wallpaper (and never
 * on the lock screen), so those are converted to JPEG once and cached.
 */
async function windowsReadyFile(item) {
  const ext = path.extname(item.file).toLowerCase();
  if (!CONVERT_EXT.includes(ext)) return item.file;
  const out = `${item.file}.jpg`;
  if (!fs.existsSync(out)) {
    const tmp = await mediaHelper.convertToJpegFile(item.file);
    fs.copyFileSync(tmp, out);
    try { fs.rmSync(path.dirname(tmp), { recursive: true, force: true }); } catch { /* temp folder */ }
  }
  return out;
}

function findDisplay(displayId) {
  return screen.getAllDisplays().find((d) => String(d.id) === String(displayId)) || null;
}

/** Puts a still picture on one monitor (Windows 8 and newer). */
async function setStillOnDisplay(item, display, fit) {
  if (!win32.available) throw new Error('Setting the wallpaper only works on Windows.');
  const file = await windowsReadyFile(item);
  desktopWallpaper.setWallpaperForMonitor(screen.dipToScreenRect(null, display.bounds), file, fit === 'span' ? 'fill' : fit);
  await refreshWindowsLook();
}

/**
 * Applies any library item as the wallpaper: still images become a normal
 * Windows wallpaper; videos, GIFs, scenes and web pages run as live ones.
 * @param {object} item
 * @param {{fit?: string, asLive?: boolean, display?: string|null}} [opts]
 *   display: a monitor id to change only that monitor (default: all monitors)
 */
async function applyItem(item, { fit, asLive = false, display = null } = {}) {
  if (!item) throw new Error('That wallpaper no longer exists.');
  if (item.kind === 'cursor') throw new Error('Cursors cannot be used as wallpapers.');
  const showLive = LIVE_KINDS.has(item.kind) || Boolean(asLive);
  const useFit = fit || settings.get().static.fit;
  const many = screen.getAllDisplays().length > 1;
  const target = display !== null && display !== undefined && display !== '' && many ? findDisplay(display) : null;
  if (display && many && !target) throw new Error('That monitor is not connected any more.');

  if (target) {
    // Only this monitor changes.
    if (!showLive) await setStillOnDisplay(item, target, useFit);
    settings.set('displays', { ...settings.get().displays, [String(target.id)]: { itemId: item.id, live: showLive } });
    await live.sync();
  } else if (showLive) {
    settings.set('displays', {});
    settings.update('live', { currentItemId: item.id });
    try {
      await live.sync();
    } catch (err) {
      settings.update('live', { currentItemId: null });
      await live.sync().catch(() => {});
      throw err;
    }
  } else {
    settings.set('displays', {});
    await wallpaper.setStaticWallpaper(await windowsReadyFile(item), useFit);
    settings.update('static', { currentItemId: item.id, fit: useFit, ...(fit ? { fitChosen: true } : {}) });
    await refreshWindowsLook();
    settings.update('live', { currentItemId: null });
    await live.sync({ skipRefresh: true });
  }
  broadcastState();
  // Accent colour and lock screen follow the main (or primary-monitor) wallpaper.
  if (!target || target.id === screen.getPrimaryDisplay().id) {
    afterWallpaperChange(item).catch((e) => log(`after wallpaper change: ${e.message}`));
  }
}

/** A monitor goes back to showing the main wallpaper. */
async function clearDisplay(displayId) {
  const displays = { ...settings.get().displays };
  delete displays[String(displayId)];
  settings.set('displays', displays);
  const d = findDisplay(displayId);
  const s = settings.get();
  const still = !s.live.currentItemId && s.static.currentItemId ? library.get(s.static.currentItemId) : null;
  if (d && still) await setStillOnDisplay(still, d, s.static.fit).catch((e) => log(`clear display: ${e.message}`));
  await live.sync();
  broadcastState();
}

/** Stops every live wallpaper; monitors go back to their still pictures. */
async function stopLive() {
  const displays = Object.fromEntries(Object.entries(settings.get().displays).filter(([, v]) => !v.live));
  settings.set('displays', displays);
  settings.update('live', { currentItemId: null });
  await live.sync();
  broadcastState();
}

/** What the primary monitor shows (used for the automatic accent colour). */
function currentMainItem() {
  const primary = screen.getPrimaryDisplay().id;
  const shown = desktopPlan().screens.find((x) => x.displayId === primary);
  return shown ? shown.item : null;
}

/** The colour to use as the Windows accent for a wallpaper. */
async function colorForItem(item) {
  if (item.kind === 'scene') return accent.SCENE_COLORS[item.scene] || null;
  if (item.kind === 'web') return null;
  return mediaHelper.dominantColor(item.file, item.kind === 'video' ? 'video' : 'image');
}

async function afterWallpaperChange(item) {
  const w = settings.get().windows;
  if (w.accentMode === 'auto' && win32.available) {
    const color = await colorForItem(item).catch((e) => { log(`accent colour: ${e.message}`); return null; });
    if (color) {
      const used = await accent.setAccentColor(color);
      settings.update('windows', { accentColor: used });
      broadcastState();
    }
  }
  if (w.lockScreenSync && item.kind === 'image' && win32.available) {
    await lockscreen.setLockScreenImage(await windowsReadyFile(item));
  }
}

/** Saves the user's original cursors once, before Driftwall first changes them. */
async function ensureCursorBackup() {
  if (settings.get().cursors.backup) return;
  const backup = await cursors.readCurrentScheme();
  settings.update('cursors', { backup });
}

function applyAppTheme() {
  nativeTheme.themeSource = settings.get().appearance.theme || 'system';
  if (mainWindow && process.platform === 'win32') {
    const dark = nativeTheme.shouldUseDarkColors;
    try {
      mainWindow.setTitleBarOverlay({ color: '#00000000', symbolColor: dark ? '#e7e7ee' : '#1d1d24', height: 44 });
    } catch { /* older Windows without overlay support */ }
  }
}

// ---------------------------------------------------------------------------
// Window and tray
// ---------------------------------------------------------------------------

function createMainWindow() {
  const dark = nativeTheme.shouldUseDarkColors;
  mainWindow = new BrowserWindow({
    width: 1240,
    height: 800,
    minWidth: 980,
    minHeight: 640,
    show: false,
    title: APP_NAME,
    icon: path.join(ASSETS, process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    backgroundColor: dark ? '#111116' : '#f6f6fa',
    // Hide the classic title bar but keep Windows' own minimise/maximise/close
    // buttons, drawn over our header (like Microsoft Store or Spotify).
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#00000000', symbolColor: dark ? '#e7e7ee' : '#1d1d24', height: 44 },
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  mainWindow.setMenu(null);
  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  mainWindow.once('ready-to-show', () => {
    if (!startHidden || !settings.get().general.startMinimized) mainWindow.show();
  });

  // Links clicked inside the app open in the normal browser, never in-app.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (e) => e.preventDefault());

  mainWindow.on('close', (e) => {
    if (quitting || !settings.get().general.closeToTray) return;
    // Keep running in the tray so live wallpapers and automation keep going.
    e.preventDefault();
    mainWindow.hide();
    if (!trayHintShown && Notification.isSupported()) {
      trayHintShown = true;
      new Notification({ title: APP_NAME, body: 'Driftwall is still running in the system tray. Right-click its icon to quit.' }).show();
    }
  });
}

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) createMainWindow();
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function createTray() {
  const icon = nativeImage.createFromPath(path.join(ASSETS, 'tray.png'));
  tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon);
  tray.setToolTip(APP_NAME);
  tray.on('click', showMainWindow);
  rebuildTrayMenu();
}

function rebuildTrayMenu() {
  if (!tray) return;
  const state = live.state;
  const s = settings.get();
  const template = [
    { label: 'Open Driftwall', click: showMainWindow },
    { type: 'separator' },
    {
      label: state.userPaused ? 'Resume live wallpaper' : 'Pause live wallpaper',
      enabled: state.running,
      click: () => { live.setUserPaused(!state.userPaused); broadcastState(); },
    },
    { label: 'Stop live wallpaper', enabled: state.running, click: () => stopLive().catch((e) => log(e.message)) },
    { label: 'Next slideshow wallpaper', enabled: s.slideshow.itemIds.length > 0, click: () => automation.nextSlide().catch((e) => log(e.message)) },
    { type: 'separator' },
    // The calendar on the wallpaper can't be clicked (it's behind the icons), so open Google Calendar from here.
    ...(calendar && calendar.isConnected() ? [
      { label: 'Open Google Calendar', click: () => shell.openExternal(GOOGLE_CALENDAR_URL).catch((e) => log(e.message)) },
      { label: 'Refresh calendar', click: () => calendar.sync() },
      { type: 'separator' },
    ] : []),
    { label: 'Quit Driftwall', click: () => { quitting = true; app.quit(); } },
  ];
  tray.setContextMenu(Menu.buildFromTemplate(template));
}

// ---------------------------------------------------------------------------
// IPC: everything the UI can ask for. Each handler validates its input.
// ---------------------------------------------------------------------------

function handle(channel, fn) {
  ipcMain.handle(channel, async (_event, ...args) => {
    try {
      return { ok: true, value: await fn(...args) };
    } catch (err) {
      log(`${channel} failed: ${err.stack || err.message}`);
      return { ok: false, error: err.message || String(err) };
    }
  });
}

function registerIpc() {
  handle('app:getState', () => fullState());
  handle('app:openDataFolder', () => shell.openPath(app.getPath('userData')));
  handle('app:openLog', () => {
    if (!fs.existsSync(logFile())) log('Log opened (nothing has gone wrong yet).');
    return shell.openPath(logFile());
  });
  handle('app:openExternal', (url) => {
    if (!/^https:\/\//i.test(String(url))) throw new Error('Only https links can be opened.');
    return shell.openExternal(url);
  });

  // ---- Library ----
  handle('library:pickFiles', async (kind) => {
    const filters = kind === 'cursor'
      ? [{ name: 'Cursors', extensions: ['cur', 'ani', 'inf'] }]
      : [
        { name: 'Wallpapers', extensions: ['jpg', 'jpeg', 'png', 'bmp', 'webp', 'avif', 'jfif', 'gif', 'mp4', 'webm', 'm4v', 'ogv', 'mkv', 'html', 'htm'] },
        { name: 'All files', extensions: ['*'] },
      ];
    const res = await dialog.showOpenDialog(mainWindow, { properties: ['openFile', 'multiSelections'], filters });
    if (res.canceled) return { added: [], sets: [], errors: [] };
    const out = library.importPaths(res.filePaths);
    broadcastState();
    return out;
  });
  handle('library:pickCursorFolder', async () => {
    const res = await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory'], title: 'Choose a cursor pack folder' });
    if (res.canceled) return { added: [], sets: [], errors: [] };
    const out = library.importPaths(res.filePaths, { cursorFolders: true });
    broadcastState();
    return out;
  });
  handle('library:importPaths', (paths) => {
    if (!Array.isArray(paths)) throw new Error('Expected a list of files.');
    const out = library.importPaths(paths.map(String));
    broadcastState();
    return out;
  });
  handle('library:update', (id, patch) => { const r = library.update(String(id), patch || {}); broadcastState(); return r; });
  handle('library:remove', async (id) => {
    id = String(id);
    const s = settings.get();
    if (s.live.currentItemId === id) settings.update('live', { currentItemId: null });
    if (s.static.currentItemId === id) settings.update('static', { currentItemId: null });
    settings.set('displays', Object.fromEntries(Object.entries(s.displays).filter(([, v]) => v.itemId !== id)));
    settings.update('slideshow', { itemIds: s.slideshow.itemIds.filter((x) => x !== id) });
    if (s.schedule.dayItemId === id) settings.update('schedule', { dayItemId: null });
    if (s.schedule.nightItemId === id) settings.update('schedule', { nightItemId: null });
    await live.sync();
    library.remove(id);
    broadcastState();
    return true;
  });

  // ---- Wallpapers ----
  handle('wallpaper:apply', (id, opts = {}) => applyItem(library.get(String(id)), {
    fit: opts.fit, asLive: Boolean(opts.asLive), display: opts.display ? String(opts.display) : null,
  }));
  handle('wallpaper:clearDisplay', (displayId) => clearDisplay(String(displayId)));
  handle('wallpaper:setFit', async (fit) => {
    if (!wallpaper.FIT_MODES[fit]) throw new Error('Unknown fit mode.');
    settings.update('static', { fit, fitChosen: true });
    const s = settings.get();
    const current = library.get(s.static.currentItemId);
    if (current && !s.live.currentItemId && !Object.keys(s.displays).length) {
      await wallpaper.setStaticWallpaper(await windowsReadyFile(current), fit);
    }
    await refreshWindowsLook();
    await live.sync();
    broadcastState();
  });
  handle('wallpaper:setLockScreen', async (id) => {
    const item = library.get(String(id));
    if (!item || item.kind !== 'image') throw new Error('Only still pictures can be used on the lock screen.');
    await lockscreen.setLockScreenImage(await windowsReadyFile(item));
  });
  handle('live:stop', () => stopLive());
  handle('live:pause', (paused) => { live.setUserPaused(Boolean(paused)); broadcastState(); });
  handle('live:restart', () => {
    live.crashes = []; // you asked for it: try again even if it stopped a few times just now
    return live.sync({ restart: true }).then(() => broadcastState());
  });
  handle('live:options', async (patch) => {
    const allowed = ['muted', 'volume', 'speed', 'fit', 'motion', 'fps', 'pauseOnFullscreen', 'pauseOnMaximized', 'pauseOnBattery', 'mouseEffects', 'allowWebInternet', 'hostMode'];
    const clean = Object.fromEntries(Object.entries(patch || {}).filter(([k]) => allowed.includes(k)));
    if ('hostMode' in clean && !['auto', 'classic', 'modern'].includes(clean.hostMode)) throw new Error('Unknown method.');
    const before = settings.get().live;
    const needsRestart = ('hostMode' in clean && clean.hostMode !== before.hostMode) ||
      ('allowWebInternet' in clean && clean.allowWebInternet !== before.allowWebInternet);
    settings.update('live', clean);
    if (needsRestart) await live.sync({ restart: true }).catch((e) => log(`live restart: ${e.message}`));
    live.applyOptions();
    live.evaluatePause();
    broadcastState();
  });

  // ---- Windows accent colour (experimental) ----
  handle('windows:setAccent', async ({ mode, color } = {}) => {
    if (!['off', 'auto', 'manual'].includes(mode)) throw new Error('Unknown accent mode.');
    let used = settings.get().windows.accentColor;
    if (mode === 'manual' && color) used = await accent.setAccentColor(color);
    if (mode === 'auto') {
      const current = currentMainItem();
      const found = current ? await colorForItem(current).catch(() => null) : null;
      if (found) used = await accent.setAccentColor(found);
    }
    settings.update('windows', { accentMode: mode, accentColor: used });
    broadcastState();
    return used;
  });

  // ---- Cursors ----
  handle('cursors:applySet', async (setId) => {
    const { set, files } = library.resolveCursorSet(String(setId));
    await ensureCursorBackup();
    await cursors.applyCursorSet(files, set.name);
    settings.update('cursors', { activeSetId: set.id });
    broadcastState();
  });
  handle('cursors:saveSet', (set) => { const r = library.saveCursorSet(set || {}); broadcastState(); return r; });
  handle('cursors:removeSet', (id) => {
    library.removeCursorSet(String(id));
    if (settings.get().cursors.activeSetId === id) settings.update('cursors', { activeSetId: null });
    broadcastState();
  });
  handle('cursors:resetDefault', async () => {
    await ensureCursorBackup();
    await cursors.resetToWindowsDefault();
    settings.update('cursors', { activeSetId: null, size: 32 });
    broadcastState();
  });
  handle('cursors:restoreBackup', async () => {
    const backup = settings.get().cursors.backup;
    if (!backup) throw new Error('There is nothing to restore yet. Your cursors have not been changed by Driftwall.');
    await cursors.restoreScheme(backup);
    settings.update('cursors', { activeSetId: null, size: backup.CursorBaseSize || 32 });
    broadcastState();
  });
  handle('cursors:setSize', async (px) => {
    await ensureCursorBackup();
    const size = await cursors.setCursorSize(Number(px) || 32);
    settings.update('cursors', { size });
    broadcastState();
    return size;
  });
  /**
   * Creates a .cur from pixels prepared by the UI (AI result or any image).
   * images: [{ width, height, rgba }] at several sizes; hotspot is 0..1.
   */
  handle('cursors:createFromPixels', ({ name, role, images, frames, hotspot, prompt }) => {
    const hx = Math.min(1, Math.max(0, Number(hotspot?.x) || 0));
    const hy = Math.min(1, Math.max(0, Number(hotspot?.y) || 0));
    const toImages = (list) => list.map((img) => ({
      width: img.width,
      height: img.height,
      rgba: Buffer.from(img.rgba),
      hotspotX: hx * (img.width - 1),
      hotspotY: hy * (img.height - 1),
    }));
    let buf;
    let ext = '.cur';
    if (Array.isArray(frames) && frames.length > 1) {
      // Several frames (from a GIF): an animated .ani cursor.
      buf = buildAni(frames.map((f) => ({ images: toImages(f.images || []), delayMs: f.delayMs })));
      ext = '.ani';
    } else {
      const list = Array.isArray(frames) && frames.length === 1 ? frames[0].images : images;
      if (!Array.isArray(list) || !list.length) throw new Error('No image data.');
      buf = buildCur(toImages(list));
    }
    if (!cursors.ROLE_IDS.includes(role)) role = 'Arrow';
    const item = library.addBuffer(buf, {
      kind: 'cursor', ext, name: String(name || 'AI cursor').slice(0, 80), source: prompt ? 'ai' : 'import', prompt, role,
    });
    broadcastState();
    return item;
  });

  // ---- Windows theme ----
  handle('theme:setWindows', (mode) => theme.setWindowsTheme(mode === 'light' ? 'light' : 'dark'));
  handle('theme:getWindows', () => theme.getWindowsTheme());

  // ---- Settings ----
  handle('settings:update', (section, patch) => {
    const allowedSections = ['appearance', 'general', 'slideshow', 'schedule', 'ai', 'static', 'windows'];
    if (!allowedSections.includes(section)) throw new Error('That setting cannot be changed here.');
    patch = patch || {};
    if (section === 'windows') patch = { lockScreenSync: Boolean(patch.lockScreenSync) };
    // Slideshow and Day & night would fight over the wallpaper, so only one
    // can be on. Turning one on turns the other off (the UI says so).
    let turnedOff = null;
    if (section === 'slideshow' && patch.enabled && settings.get().schedule.enabled) {
      settings.update('schedule', { enabled: false });
      turnedOff = 'schedule';
    }
    if (section === 'schedule' && patch.enabled && settings.get().slideshow.enabled) {
      settings.update('slideshow', { enabled: false });
      turnedOff = 'slideshow';
    }
    settings.update(section, patch);
    if (section === 'appearance') applyAppTheme();
    if (section === 'general' && 'launchAtLogin' in (patch || {})) {
      app.setLoginItemSettings({ openAtLogin: Boolean(patch.launchAtLogin), args: ['--hidden'] });
    }
    if (section === 'slideshow' || section === 'schedule') automation.reset(section, patch);
    broadcastState();
    return { turnedOff };
  });
  handle('automation:nextSlide', () => automation.nextSlide());

  // ---- AI ----
  handle('secrets:set', (provider, key) => {
    if (!providers.PROVIDERS.some((p) => p.id === provider)) throw new Error('Unknown provider.');
    const status = secrets.set(provider, key);
    broadcastState();
    return status;
  });
  handle('ai:buildPrompt', (opts) => prompts.buildPrompt(opts || {}));
  handle('ai:generate', async (opts = {}) => {
    opts = opts || {};
    const s = settings.get().ai;
    const provider = opts.provider || s.provider;
    const model = provider === 'openai' ? s.openaiModel : provider === 'gemini' ? s.geminiModel : s.compatibleModel;
    // The prompt can be edited by the user; otherwise build it from the template.
    const prompt = (opts.prompt && String(opts.prompt).trim()) || prompts.buildPrompt(opts);
    let reference;
    if (opts.reference && opts.reference.data) {
      const mimeType = ['image/png', 'image/jpeg', 'image/webp'].includes(opts.reference.mimeType) ? opts.reference.mimeType : 'image/png';
      reference = { data: Buffer.from(opts.reference.data), mimeType };
      if (reference.data.length > 20 * 1024 * 1024) throw new Error('The reference image is too large (max 20 MB).');
    }
    if (opts.role && !cursors.ROLE_IDS.includes(opts.role)) opts.role = undefined;
    const result = await providers.generateImage({
      provider,
      apiKey: secrets.get(provider),
      model,
      prompt,
      kind: opts.kind === 'cursor' ? 'cursor' : 'wallpaper',
      reference,
      baseUrl: s.compatibleBaseUrl,
      quality: s.quality,
    });
    const id = `ai-${Date.now()}`;
    aiResults.set(id, { ...result, prompt, kind: opts.kind });
    // Remember the last 20 prompts so they can be reused with one click.
    if (!opts.skipHistory) {
      const entry = {
        kind: opts.kind === 'cursor' ? 'cursor' : 'wallpaper',
        templateId: String(opts.templateId || ''),
        subject: String(opts.subject || '').slice(0, 200),
        prompt: opts.prompt ? String(opts.prompt).slice(0, 4000) : '',
        at: Date.now(),
      };
      const same = (h) => h.kind === entry.kind && h.templateId === entry.templateId && h.subject === entry.subject && h.prompt === entry.prompt;
      settings.update('ai', { history: [entry, ...(settings.get().ai.history || []).filter((h) => !same(h))].slice(0, 20) });
      broadcastState();
    }
    // Only keep the latest few results in memory.
    while (aiResults.size > 6) aiResults.delete(aiResults.keys().next().value);
    return { id, prompt, revisedPrompt: result.revisedPrompt, dataUrl: `data:${result.mimeType};base64,${result.data.toString('base64')}` };
  });
  handle('ai:clearHistory', () => { settings.update('ai', { history: [] }); broadcastState(); });

  // ---- Google Calendar ----
  handle('calendar:saveClient', (data) => calendar.saveClient(data || {}));
  handle('calendar:importClientFile', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Choose the JSON file you downloaded from Google Cloud',
      properties: ['openFile'],
      filters: [{ name: 'Google client file', extensions: ['json'] }],
    });
    if (res.canceled) return null;
    const file = res.filePaths[0];
    if (fs.statSync(file).size > 64 * 1024) throw new Error('That file is too big to be a Google client file.');
    return calendar.importClientJson(fs.readFileSync(file, 'utf8'));
  });
  handle('calendar:importClientText', (text) => calendar.importClientJson(String(text || '').slice(0, 64 * 1024)));
  handle('calendar:removeClient', () => calendar.removeClient());
  handle('calendar:signIn', () => calendar.signIn());
  handle('calendar:cancelSignIn', () => calendar.cancelSignIn());
  handle('calendar:signOut', () => calendar.signOut());
  handle('calendar:refresh', () => calendar.sync());
  handle('calendar:setOptions', async (patch = {}) => {
    patch = patch || {};
    const clean = {};
    if ('showOnDesktop' in patch) clean.showOnDesktop = Boolean(patch.showOnDesktop);
    if ('showTitles' in patch) clean.showTitles = Boolean(patch.showTitles);
    if ('showDetails' in patch) clean.showDetails = Boolean(patch.showDetails);
    if (CALENDAR_LAYOUTS.includes(patch.layout)) clean.layout = patch.layout;
    if (['week', 'rolling'].includes(patch.weekMode)) clean.weekMode = patch.weekMode;
    if (CALENDAR_ICON_ROOM.includes(patch.iconRoom)) clean.iconRoom = patch.iconRoom;
    if ([1, 2, 3, 4].includes(Number(patch.iconRows))) clean.iconRows = Number(patch.iconRows);
    if (CALENDAR_POSITIONS.includes(patch.position)) clean.position = patch.position;
    if (CALENDAR_SIZES.includes(patch.size)) clean.size = patch.size;
    if (['primary', 'all'].includes(patch.displays)) clean.displays = patch.displays;
    if ([1, 3, 7, 14].includes(Number(patch.daysAhead))) clean.daysAhead = Number(patch.daysAhead);
    if (patch.choices && typeof patch.choices === 'object') {
      // Only calendars Google listed for this account.
      const known = new Set(calendar.calendars.map((c) => c.id));
      const choices = { ...settings.get().calendar.choices };
      for (const [id, on] of Object.entries(patch.choices)) if (known.has(id)) choices[id] = Boolean(on);
      clean.choices = choices;
    }
    settings.update('calendar', clean);
    await calendar.settingsChanged(clean);
    return calendar.publicState();
  });
  handle('ai:saveWallpaper', async ({ id, name, apply }) => {
    const r = aiResults.get(String(id));
    if (!r) throw new Error('That image is no longer available. Please generate it again.');
    const ext = r.mimeType === 'image/jpeg' ? '.jpg' : r.mimeType === 'image/webp' ? '.webp' : '.png';
    const item = library.addBuffer(r.data, { kind: 'image', ext, name: String(name || 'AI wallpaper').slice(0, 80), prompt: r.prompt });
    // Show it in the library first, so it is there even if applying fails.
    broadcastState();
    if (apply) await applyItem(library.get(item.id));
    return item;
  });
}

// ---------------------------------------------------------------------------
// Startup and shutdown
// ---------------------------------------------------------------------------

app.on('second-instance', showMainWindow);

app.whenReady().then(async () => {
  if (!isFirstInstance) return; // quitting: the first copy has been asked to show itself
  const dataDir = app.getPath('userData');
  settings = new SettingsStore(dataDir);
  library = new Library(dataDir, ASSETS);
  secrets = new SecretStore(dataDir, safeStorage);
  calendar = new CalendarService({
    getSettings: () => settings.get().calendar,
    updateSettings: (patch) => settings.update('calendar', patch),
    store: new SecretStore(dataDir, safeStorage, 'calendar-secrets.json'),
    openExternal: (url) => shell.openExternal(url),
    onChange: onCalendarChange,
    log,
  });
  setupLiveSession(() => settings.get());
  live = new LiveWallpaperManager({ getSettings: () => settings.get(), getPlan: livePlan, onStateChange: () => broadcastState(), log });
  automation = new Automation({
    getSettings: () => settings.get(),
    updateSettings: (section, patch) => settings.update(section, patch),
    getItem: (id) => library.get(id),
    applyItem: (item) => applyItem(item),
    setTheme: (mode) => theme.setWindowsTheme(mode),
    log,
  });

  applyAppTheme();
  nativeTheme.on('updated', () => { applyAppTheme(); broadcastState(); });
  registerIpc();
  createMainWindow();
  createTray();

  // Bring back the live wallpapers that were running last time. Without
  // "restore", start with still pictures only.
  const s = settings.get();
  if (!s.general.restoreOnStart) {
    settings.update('live', { currentItemId: null });
    settings.set('displays', Object.fromEntries(Object.entries(s.displays).filter(([, v]) => !v.live)));
  }
  live.setCalendar(calendar.overlayData());
  calendarSig = [...calendarDisplays()].sort().join(',');
  await refreshWindowsLook();
  live.sync().catch((e) => log(`restore live: ${e.message}`));
  automation.start();
  calendar.start();
  watchStillPictures();
  // Events may have changed while the PC was asleep or locked.
  powerMonitor.on('resume', () => calendar.wake());
  powerMonitor.on('unlock-screen', () => calendar.wake());
});

app.on('before-quit', () => {
  quitting = true;
  automation?.stop();
  calendar?.stop();
  calendar?.cancelSignIn();
  // Close live windows and repaint the normal wallpaper so nothing is left behind.
  live?.shutdown();
  mediaHelper.dispose();
  try { settings?.saveNow(); } catch (e) { log(`save settings: ${e.message}`); }
});

// Keep running when the window closes; the tray icon is how you quit.
app.on('window-all-closed', () => {
  if (!settings?.get().general.closeToTray) app.quit();
});
