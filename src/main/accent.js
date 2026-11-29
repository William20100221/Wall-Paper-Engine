/*
 * Driftwall - Windows personalization app
 * Copyright (c) 2026 William (William20100221). Licensed under the MIT License.
 *
 * accent.js - sets the Windows accent colour (used by Start, the taskbar,
 * title bars and buttons in Settings).
 *
 * Windows has no public API for this, so we write the same registry values
 * the Settings app writes and then tell Windows that colours changed:
 *   HKCU\...\Explorer\Accent  AccentPalette   8 shades, 4 bytes each (R,G,B,0)
 *                             AccentColorMenu the accent as 0xAABBGGRR
 *                             StartColorMenu  a darker shade, 0xAABBGGRR
 *   HKCU\...\DWM              AccentColor     0xAABBGGRR
 *                             ColorizationColor / ColorizationAfterglow 0xAARRGGBB
 * Marked "experimental" in the app because Microsoft may change it.
 */
'use strict';

const win32 = require('./native/win32');
const registry = require('./native/registry');

const ACCENT_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Accent';
const DWM_KEY = 'HKCU\\Software\\Microsoft\\Windows\\DWM';
const DESKTOP_KEY = 'HKCU\\Control Panel\\Desktop';

function parseHex(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
  if (!m) throw new Error('Colours must look like #5b5bd6.');
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHex([r, g, b]) {
  return `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
}

function rgbToHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h / 6, s, l];
}

function hslToRgb([h, s, l]) {
  if (!s) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue = (t) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [hue(h + 1 / 3) * 255, hue(h) * 255, hue(h - 1 / 3) * 255];
}

/**
 * Makes any colour usable as an accent: not too pale, too dark or too grey,
 * so white text on it stays readable (like Windows' own colour picker does).
 */
function normalizeAccent(hex) {
  const [h, s, l] = rgbToHsl(parseHex(hex));
  return toHex(hslToRgb([h, Math.max(s, 0.35), Math.min(0.58, Math.max(0.34, l))]));
}

/** Mixes a colour towards white (amount > 0) or black (amount < 0). */
function shade(rgb, amount) {
  const target = amount > 0 ? 255 : 0;
  const a = Math.abs(amount);
  return rgb.map((v) => Math.round(v + (target - v) * a));
}

/**
 * The 8 shades Windows stores: three lighter, the accent, three darker and
 * a complementary "alert" colour. Returns hex strings and the 32 raw bytes.
 */
function buildPalette(hex) {
  const base = parseHex(hex);
  const [h, s, l] = rgbToHsl(base);
  const shades = [
    shade(base, 0.6), shade(base, 0.4), shade(base, 0.2), base,
    shade(base, -0.25), shade(base, -0.45), shade(base, -0.65),
    hslToRgb([(h + 0.5) % 1, Math.max(0.6, s), Math.min(0.55, Math.max(0.45, l))]).map(Math.round),
  ];
  const bytes = Buffer.alloc(32);
  shades.forEach(([r, g, b], i) => { bytes[i * 4] = r; bytes[i * 4 + 1] = g; bytes[i * 4 + 2] = b; bytes[i * 4 + 3] = 0; });
  return { shades: shades.map(toHex), bytes };
}

/** 0xAABBGGRR, the byte order most Windows colour values use. */
function abgr([r, g, b], a = 0xff) {
  return ((a << 24) | (b << 16) | (g << 8) | r) >>> 0;
}

/** 0xAARRGGBB, used by the older "colorization" values. */
function argb([r, g, b], a = 0xc4) {
  return ((a << 24) | (r << 16) | (g << 8) | b) >>> 0;
}

/**
 * Sets the Windows accent colour.
 * @param {string} hex e.g. "#0b84d8" (it is adjusted to stay readable)
 * @returns {Promise<string>} the colour actually used
 */
async function setAccentColor(hex) {
  if (!win32.available) throw new Error('Changing the accent colour only works on Windows.');
  const color = normalizeAccent(hex);
  const { shades, bytes } = buildPalette(color);
  const rgb = parseHex(color);
  const dark = parseHex(shades[5]);
  // Stop Windows from picking its own colour from the wallpaper.
  await registry.setValue(DESKTOP_KEY, 'AutoColorization', 'REG_DWORD', 0);
  await registry.setValue(ACCENT_KEY, 'AccentPalette', 'REG_BINARY', bytes);
  await registry.setValue(ACCENT_KEY, 'AccentColorMenu', 'REG_DWORD', abgr(rgb));
  await registry.setValue(ACCENT_KEY, 'StartColorMenu', 'REG_DWORD', abgr(dark));
  await registry.setValue(DWM_KEY, 'AccentColor', 'REG_DWORD', abgr(rgb));
  await registry.setValue(DWM_KEY, 'ColorizationColor', 'REG_DWORD', argb(rgb));
  await registry.setValue(DWM_KEY, 'ColorizationAfterglow', 'REG_DWORD', argb(rgb));
  const { HWND_BROADCAST, WM_SETTINGCHANGE, SMTO_ABORTIFHUNG } = win32.C;
  win32.SendMessageTimeoutStrW(HWND_BROADCAST, WM_SETTINGCHANGE, 0, 'ImmersiveColorSet', SMTO_ABORTIFHUNG, 2000, [0]);
  return color;
}

/** Accent colours for the built-in scenes (they have no file to measure). */
const SCENE_COLORS = { aurora: '#5b5bd6', starfield: '#3b4fd9', waves: '#5b5fe0', bokeh: '#d9467a' };

module.exports = { setAccentColor, normalizeAccent, buildPalette, parseHex, abgr, argb, SCENE_COLORS };
