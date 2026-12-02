/*
 * Driftwall - Windows personalization app
 * Copyright (c) 2026 William (William20100221). Licensed under the MIT License.
 *
 * wallpaper.js - static (still image) desktop wallpapers.
 *
 * Windows reads the "fit" mode from two registry values and then reloads the
 * wallpaper when we call SystemParametersInfo(SPI_SETDESKWALLPAPER).
 */
'use strict';

const path = require('node:path');
const win32 = require('./native/win32');
const registry = require('./native/registry');
const desktopWallpaper = require('./native/desktop-wallpaper');

const DESKTOP_KEY = 'HKCU\\Control Panel\\Desktop';

/** Fit modes shown in the UI, mapped to the registry values Windows expects. */
const FIT_MODES = {
  fill: { style: '10', tile: '0' },
  fit: { style: '6', tile: '0' },
  stretch: { style: '2', tile: '0' },
  center: { style: '0', tile: '0' },
  tile: { style: '0', tile: '1' },
  span: { style: '22', tile: '0' }, // stretches one image across all monitors
};

/** Image types Windows can use directly as a desktop background. */
const STATIC_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.bmp', '.jfif'];

function isStaticImage(file) {
  return STATIC_EXTENSIONS.includes(path.extname(file).toLowerCase());
}

/**
 * Sets a still image as the Windows wallpaper.
 * @param {string} file absolute path to the image
 * @param {keyof FIT_MODES} fit how the image should be scaled
 */
async function setStaticWallpaper(file, fit = 'fill') {
  if (!win32.available) throw new Error('Setting the wallpaper only works on Windows.');
  const mode = FIT_MODES[fit] || FIT_MODES.fill;
  await registry.setValue(DESKTOP_KEY, 'WallpaperStyle', 'REG_SZ', mode.style);
  await registry.setValue(DESKTOP_KEY, 'TileWallpaper', 'REG_SZ', mode.tile);
  const { SPI_SETDESKWALLPAPER, SPIF_UPDATEINIFILE, SPIF_SENDCHANGE } = win32.C;
  const ok = win32.SystemParametersInfoStrW(
    SPI_SETDESKWALLPAPER, 0, path.resolve(file), SPIF_UPDATEINIFILE | SPIF_SENDCHANGE
  );
  if (!ok) throw new Error('Windows refused to set that image as the wallpaper.');
}

/** Path of the wallpaper Windows is showing right now ('' if unknown). */
function getCurrentWallpaper() {
  if (!win32.available) return '';
  try {
    return win32.getCurrentWallpaper();
  } catch {
    return '';
  }
}

/**
 * Asks Windows to repaint the desktop with the current wallpaper. Used after a
 * live wallpaper closes so no frozen video frame is left behind.
 */
function refreshDesktop() {
  if (!win32.available) return;
  // With different pictures on different monitors, the classic call below
  // would put one picture on all of them, so set each monitor again instead.
  try {
    const monitors = desktopWallpaper.listMonitors();
    if (monitors.length > 1 && new Set(monitors.map((m) => m.wallpaper)).size > 1) {
      if (desktopWallpaper.reapplyWallpapers(monitors) > 0) return;
    }
  } catch { /* fall back to the classic call */ }
  const current = getCurrentWallpaper();
  const { SPI_SETDESKWALLPAPER, SPIF_SENDCHANGE } = win32.C;
  win32.SystemParametersInfoStrW(SPI_SETDESKWALLPAPER, 0, current, SPIF_SENDCHANGE);
}

/** Registry WallpaperStyle + TileWallpaper -> our fit name ('' if unknown). */
function fitFromRegistry(style, tile) {
  if (String(tile) === '1') return 'tile';
  const found = Object.keys(FIT_MODES).find((k) => FIT_MODES[k].style === String(style) && FIT_MODES[k].tile === '0');
  return found || '';
}

/** "R G B" from HKCU\Control Panel\Colors -> "#rrggbb" ('' if unreadable). */
function colorFromRegistry(text) {
  const parts = String(text || '').trim().split(/\s+/).map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return '';
  return `#${parts.map((n) => n.toString(16).padStart(2, '0')).join('')}`;
}

/**
 * How Windows draws its wallpaper right now: the picture fit you chose in
 * Settings > Personalisation > Background, and the background colour around it.
 * @returns {Promise<{fit: string, color: string}>} fit is '' when it can't be read
 */
async function windowsLook() {
  if (!win32.available) return { fit: '', color: '' };
  try {
    return desktopWallpaper.getLook();
  } catch { /* older Windows: read the registry instead */ }
  try {
    const desk = await registry.queryKey(DESKTOP_KEY);
    const colors = await registry.queryKey('HKCU\\Control Panel\\Colors');
    return {
      fit: fitFromRegistry(desk.WallpaperStyle && desk.WallpaperStyle.data, desk.TileWallpaper && desk.TileWallpaper.data),
      color: colorFromRegistry(colors.Background && colors.Background.data),
    };
  } catch {
    return { fit: '', color: '' };
  }
}

module.exports = {
  FIT_MODES, STATIC_EXTENSIONS, isStaticImage, setStaticWallpaper, getCurrentWallpaper, refreshDesktop, windowsLook, fitFromRegistry, colorFromRegistry,
};
