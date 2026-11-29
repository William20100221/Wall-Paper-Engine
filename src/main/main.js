/*
 * Driftwall - Windows personalization app
 * Copyright (c) 2026 William (William20100221). Licensed under the MIT License.
 *
 * main.js - the app's "main process": creates the window and tray icon, and
 * connects the user interface (renderer) to the features that need Windows
 * access (wallpapers, cursors, theme, AI requests).
 *
 * The UI never touches the system directly. It calls the functions exposed
 * in src/preload/preload.js, which arrive here as IPC messages.
 */
'use strict';

const path = require('node:path');
const fs = require('node:fs');
const {
  app, BrowserWindow, ipcMain, dialog, shell, Tray, Menu, nativeTheme, nativeImage, safeStorage, Notification,
} = require('electron');

const { SettingsStore } = require('./settings');
const { Library } = require('./library');
const { SecretStore } = require('./secrets');
const { LiveWallpaperManager } = require('./live');
const { Automation } = require('./automation');
const wallpaper = require('./wallpaper');
const cursors = require('./cursors');
const theme = require('./theme');
const { buildCur } = require('./curfile');
const prompts = require('./ai/prompts');
const providers = require('./ai/providers');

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
if (!app.requestSingleInstanceLock()) {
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

function log(msg) {
  try {
    fs.appendFileSync(path.join(app.getPath('userData'), 'driftwall.log'), `${new Date().toISOString()} ${msg}\n`);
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
    currentWallpaper: wallpaper.getCurrentWallpaper(),
    secrets: secrets.status(),
    canSaveKeys: secrets.canPersist(),
    providers: providers.PROVIDERS,
    templates: { wallpaper: prompts.WALLPAPER_TEMPLATES, cursor: prompts.CURSOR_TEMPLATES },
    palettes: prompts.PALETTES,
    fitModes: Object.keys(wallpaper.FIT_MODES),
    cursorRoles: cursors.ROLES,
    darkMode: nativeTheme.shouldUseDarkColors,
  };
}

/**
 * Applies any library item as the wallpaper: still images become a normal
 * Windows wallpaper; videos, GIFs, scenes and web pages run as live ones.
 */
async function applyItem(item, { fit, asLive = false } = {}) {
  if (!item) throw new Error('That wallpaper no longer exists.');
  if (LIVE_KINDS.has(item.kind) || asLive) {
    await live.start(item);
    settings.update('live', { currentItemId: item.id });
  } else if (item.kind === 'image') {
    live.stop();
    const useFit = fit || settings.get().static.fit;
    await wallpaper.setStaticWallpaper(item.file, useFit);
    settings.update('static', { currentItemId: item.id, fit: useFit });
    settings.update('live', { currentItemId: null });
  } else {
    throw new Error('Cursors cannot be used as wallpapers.');
  }
  broadcastState();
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
    { label: 'Stop live wallpaper', enabled: state.running, click: () => { live.stop(); settings.update('live', { currentItemId: null }); broadcastState(); } },
    { label: 'Next slideshow wallpaper', enabled: s.slideshow.itemIds.length > 0, click: () => automation.nextSlide().catch((e) => log(e.message)) },
    { type: 'separator' },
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
  handle('app:openExternal', (url) => {
    if (!/^https:\/\//i.test(String(url))) throw new Error('Only https links can be opened.');
    return shell.openExternal(url);
  });

  // ---- Library ----
  handle('library:pickFiles', async (kind) => {
    const filters = kind === 'cursor'
      ? [{ name: 'Cursors', extensions: ['cur', 'ani', 'inf'] }]
      : [
        { name: 'Wallpapers', extensions: ['jpg', 'jpeg', 'png', 'bmp', 'webp', 'jfif', 'gif', 'mp4', 'webm', 'm4v', 'mkv', 'html', 'htm'] },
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
    const out = library.importPaths(res.filePaths);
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
  handle('library:remove', (id) => {
    id = String(id);
    const s = settings.get();
    if (s.live.currentItemId === id) { live.stop(); settings.update('live', { currentItemId: null }); }
    settings.update('slideshow', { itemIds: s.slideshow.itemIds.filter((x) => x !== id) });
    library.remove(id);
    broadcastState();
    return true;
  });

  // ---- Wallpapers ----
  handle('wallpaper:apply', (id, opts = {}) => applyItem(library.get(String(id)), opts));
  handle('wallpaper:setFit', async (fit) => {
    if (!wallpaper.FIT_MODES[fit]) throw new Error('Unknown fit mode.');
    settings.update('static', { fit });
    const current = library.get(settings.get().static.currentItemId);
    if (current && !live.state.running) await wallpaper.setStaticWallpaper(current.file, fit);
    broadcastState();
  });
  handle('live:stop', () => { live.stop(); settings.update('live', { currentItemId: null }); broadcastState(); });
  handle('live:pause', (paused) => { live.setUserPaused(Boolean(paused)); broadcastState(); });
  handle('live:options', (patch) => {
    const allowed = ['muted', 'volume', 'speed', 'fit', 'motion', 'fps', 'pauseOnFullscreen', 'pauseOnBattery'];
    const clean = Object.fromEntries(Object.entries(patch || {}).filter(([k]) => allowed.includes(k)));
    settings.update('live', clean);
    live.applyOptions();
    live.evaluatePause();
    broadcastState();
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
  handle('cursors:createFromPixels', ({ name, role, images, hotspot, prompt }) => {
    if (!Array.isArray(images) || !images.length) throw new Error('No image data.');
    const hx = Math.min(1, Math.max(0, Number(hotspot?.x) || 0));
    const hy = Math.min(1, Math.max(0, Number(hotspot?.y) || 0));
    const buf = buildCur(images.map((img) => ({
      width: img.width,
      height: img.height,
      rgba: Buffer.from(img.rgba),
      hotspotX: hx * (img.width - 1),
      hotspotY: hy * (img.height - 1),
    })));
    const item = library.addBuffer(buf, {
      kind: 'cursor', ext: '.cur', name: String(name || 'AI cursor').slice(0, 80), source: prompt ? 'ai' : 'import', prompt, role: role || 'Arrow',
    });
    broadcastState();
    return item;
  });

  // ---- Windows theme ----
  handle('theme:setWindows', (mode) => theme.setWindowsTheme(mode === 'light' ? 'light' : 'dark'));
  handle('theme:getWindows', () => theme.getWindowsTheme());

  // ---- Settings ----
  handle('settings:update', (section, patch) => {
    const allowedSections = ['appearance', 'general', 'slideshow', 'schedule', 'ai', 'static'];
    if (!allowedSections.includes(section)) throw new Error('That setting cannot be changed here.');
    settings.update(section, patch || {});
    if (section === 'appearance') applyAppTheme();
    if (section === 'general' && 'launchAtLogin' in (patch || {})) {
      app.setLoginItemSettings({ openAtLogin: Boolean(patch.launchAtLogin), args: ['--hidden'] });
    }
    if (section === 'slideshow' || section === 'schedule') automation.reset();
    broadcastState();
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
  handle('ai:generate', async (opts) => {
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
    // Only keep the latest few results in memory.
    while (aiResults.size > 6) aiResults.delete(aiResults.keys().next().value);
    return { id, prompt, revisedPrompt: result.revisedPrompt, dataUrl: `data:${result.mimeType};base64,${result.data.toString('base64')}` };
  });
  handle('ai:saveWallpaper', async ({ id, name, apply }) => {
    const r = aiResults.get(String(id));
    if (!r) throw new Error('That image is no longer available. Please generate it again.');
    const ext = r.mimeType === 'image/jpeg' ? '.jpg' : r.mimeType === 'image/webp' ? '.webp' : '.png';
    const item = library.addBuffer(r.data, { kind: 'image', ext, name: String(name || 'AI wallpaper').slice(0, 80), prompt: r.prompt });
    if (apply) await applyItem(library.get(item.id));
    broadcastState();
    return item;
  });
}

// ---------------------------------------------------------------------------
// Startup and shutdown
// ---------------------------------------------------------------------------

app.on('second-instance', showMainWindow);

app.whenReady().then(async () => {
  const dataDir = app.getPath('userData');
  settings = new SettingsStore(dataDir);
  library = new Library(dataDir, ASSETS);
  secrets = new SecretStore(dataDir, safeStorage);
  live = new LiveWallpaperManager({ getSettings: () => settings.get(), onStateChange: () => broadcastState() });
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

  // Bring back the live wallpaper that was running last time.
  const s = settings.get();
  if (s.general.restoreOnStart && s.live.currentItemId) {
    const item = library.get(s.live.currentItemId);
    if (item) live.start(item).catch((e) => log(`restore live: ${e.message}`));
  }
  automation.start();
});

app.on('before-quit', () => {
  quitting = true;
  automation?.stop();
  // Close live windows and repaint the normal wallpaper so nothing is left behind.
  live?.stop();
  settings?.saveNow();
});

// Keep running when the window closes; the tray icon is how you quit.
app.on('window-all-closed', () => {
  if (!settings?.get().general.closeToTray) app.quit();
});
