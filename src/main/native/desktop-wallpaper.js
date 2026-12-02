/*
 * Driftwall - Windows personalization app
 * Copyright (c) 2026 William (William20100221). Licensed under the MIT License.
 *
 * desktop-wallpaper.js - a different still wallpaper on each monitor.
 *
 * The classic SystemParametersInfo call sets one picture for every screen.
 * Windows 8+ has a COM interface, IDesktopWallpaper, that can set a picture
 * per monitor. COM objects are just a pointer to a table of functions
 * ("vtable"), so we can call them with koffi without any C++ code.
 */
'use strict';

const isWindows = process.platform === 'win32';

// IDesktopWallpaper method positions in its vtable (after IUnknown's 3).
const VT = {
  Release: 2, SetWallpaper: 3, GetWallpaper: 4, GetMonitorDevicePathAt: 5, GetMonitorDevicePathCount: 6, GetMonitorRECT: 7,
  GetBackgroundColor: 9, SetPosition: 10, GetPosition: 11,
};
/** DESKTOP_WALLPAPER_POSITION values */
const POSITIONS = { center: 0, tile: 1, stretch: 2, fit: 3, fill: 4, span: 5 };

let api = null;
function native() {
  if (!isWindows) throw new Error('Per-monitor wallpapers only work on Windows.');
  if (api) return api;
  const koffi = require('koffi');
  const ole32 = koffi.load('ole32.dll');
  const GUID = koffi.struct('DW_GUID', { Data1: 'uint32_t', Data2: 'uint16_t', Data3: 'uint16_t', Data4: koffi.array('uint8_t', 8) });
  const RECT = koffi.struct('DW_RECT', { left: 'int32_t', top: 'int32_t', right: 'int32_t', bottom: 'int32_t' });
  api = {
    koffi,
    GUID,
    CoInitializeEx: ole32.func('int32_t __stdcall CoInitializeEx(void *reserved, uint32_t flags)'),
    CoCreateInstance: ole32.func('int32_t __stdcall CoCreateInstance(DW_GUID *clsid, void *outer, uint32_t ctx, DW_GUID *iid, _Out_ void **obj)'),
    CoTaskMemFree: ole32.func('void __stdcall CoTaskMemFree(void *ptr)'),
    protos: {
      Release: koffi.proto('uint32_t __stdcall DW_Release(void *self)'),
      SetWallpaper: koffi.proto('int32_t __stdcall DW_SetWallpaper(void *self, str16 monitor, str16 path)'),
      GetWallpaper: koffi.proto('int32_t __stdcall DW_GetWallpaper(void *self, str16 monitor, _Out_ void **path)'),
      GetMonitorDevicePathAt: koffi.proto('int32_t __stdcall DW_GetPathAt(void *self, uint32_t index, _Out_ void **path)'),
      GetMonitorDevicePathCount: koffi.proto('int32_t __stdcall DW_GetPathCount(void *self, _Out_ uint32_t *count)'),
      GetMonitorRECT: koffi.proto('int32_t __stdcall DW_GetRect(void *self, str16 monitor, _Out_ DW_RECT *rect)'),
      SetPosition: koffi.proto('int32_t __stdcall DW_SetPosition(void *self, int position)'),
      GetPosition: koffi.proto('int32_t __stdcall DW_GetPosition(void *self, _Out_ int *position)'),
      GetBackgroundColor: koffi.proto('int32_t __stdcall DW_GetBackgroundColor(void *self, _Out_ uint32_t *color)'),
    },
    RECT,
  };
  return api;
}

/** "{C2CF3110-460E-4fc1-B9D0-8A1C0C9CC4BD}" -> GUID struct */
function parseGuid(text) {
  const hex = text.replace(/[{}-]/g, '');
  const bytes = [];
  for (let i = 16; i < 32; i += 2) bytes.push(parseInt(hex.slice(i, i + 2), 16));
  return { Data1: parseInt(hex.slice(0, 8), 16), Data2: parseInt(hex.slice(8, 12), 16), Data3: parseInt(hex.slice(12, 16), 16), Data4: bytes };
}

const CLSID_DesktopWallpaper = '{C2CF3110-460E-4fc1-B9D0-8A1C0C9CC4BD}';
const IID_IDesktopWallpaper = '{B92B56A9-8B55-4E14-9A89-0199BBB6F93B}';

/** Runs `fn(call)` with a fresh IDesktopWallpaper object, then releases it. */
function withWallpaperObject(fn) {
  const a = native();
  a.CoInitializeEx(null, 0x2); // apartment-threaded; "already initialised" is fine
  const out = [null];
  const hr = a.CoCreateInstance(parseGuid(CLSID_DesktopWallpaper), null, 0x17, parseGuid(IID_IDesktopWallpaper), out);
  if (hr < 0 || !out[0]) throw new Error(`Windows could not open the wallpaper service (0x${(hr >>> 0).toString(16)}).`);
  const obj = out[0];
  const vtbl = a.koffi.decode(obj, 'void *');
  const call = (name, ...args) => {
    const proto = a.protos[name];
    const fnPtr = a.koffi.decode(vtbl, VT[name] * 8, a.koffi.pointer(proto));
    const res = a.koffi.call(fnPtr, proto, obj, ...args);
    if (typeof res === 'number' && name !== 'Release' && res < 0) {
      throw new Error(`${name} failed (0x${(res >>> 0).toString(16)}).`);
    }
    return res;
  };
  try {
    return fn(call, a);
  } finally {
    try { call('Release'); } catch { /* ignore */ }
  }
}

/** Reads a CoTaskMem-allocated UTF-16 string and frees it. */
function takeString(a, ptr) {
  if (!ptr) return '';
  const text = a.koffi.decode(ptr, 'char16_t', -1);
  a.CoTaskMemFree(ptr);
  return text;
}

/**
 * Lists monitors as Windows' wallpaper service sees them, with the picture
 * each one shows right now.
 * @returns {{id: string, rect: {x:number,y:number,width:number,height:number}, wallpaper: string}[]}
 */
function listMonitors() {
  return withWallpaperObject((call, a) => {
    const count = [0];
    call('GetMonitorDevicePathCount', count);
    const list = [];
    for (let i = 0; i < count[0]; i++) {
      const p = [null];
      call('GetMonitorDevicePathAt', i, p);
      const id = takeString(a, p[0]);
      const r = {};
      try { call('GetMonitorRECT', id, r); } catch { continue; } // monitor not attached
      let wallpaper = '';
      try {
        const w = [null];
        call('GetWallpaper', id, w);
        wallpaper = takeString(a, w[0]);
      } catch { /* no picture (e.g. a solid colour) */ }
      list.push({ id, rect: { x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top }, wallpaper });
    }
    return list;
  });
}

/**
 * Sets each monitor's picture again. Used to repaint the desktop after a live
 * wallpaper closes without losing different pictures on different monitors.
 * A picture that was deleted is skipped instead of stopping the others.
 * @returns {number} how many monitors were repainted
 */
function reapplyWallpapers(monitors) {
  return withWallpaperObject((call) => {
    let done = 0;
    for (const m of monitors) {
      if (!m.wallpaper) continue;
      try { call('SetWallpaper', m.id, m.wallpaper); done++; } catch { /* missing file */ }
    }
    return done;
  });
}

/**
 * Finds the monitor whose physical rectangle best matches `rect`.
 * Exported for tests.
 */
function matchMonitor(monitors, rect) {
  let best = null;
  let bestScore = Infinity;
  for (const m of monitors) {
    const score = Math.abs(m.rect.x - rect.x) + Math.abs(m.rect.y - rect.y) + Math.abs(m.rect.width - rect.width) + Math.abs(m.rect.height - rect.height);
    if (score < bestScore) { best = m; bestScore = score; }
  }
  return best;
}

/**
 * Sets a picture on one monitor.
 * @param {{x,y,width,height}} physicalRect the monitor's bounds in physical pixels
 * @param {string} file absolute path
 * @param {string} fit fill | fit | stretch | center | tile
 */
function setWallpaperForMonitor(physicalRect, file, fit = 'fill') {
  const monitor = matchMonitor(listMonitors(), physicalRect);
  if (!monitor) throw new Error('That monitor could not be found.');
  withWallpaperObject((call) => {
    if (fit in POSITIONS && fit !== 'span') call('SetPosition', POSITIONS[fit]);
    call('SetWallpaper', monitor.id, file);
  });
  return monitor.id;
}

/** COLORREF (0x00BBGGRR) -> "#rrggbb" */
function colorRefToHex(ref) {
  const n = Number(ref) >>> 0;
  const hex = (v) => v.toString(16).padStart(2, '0');
  return `#${hex(n & 0xff)}${hex((n >> 8) & 0xff)}${hex((n >> 16) & 0xff)}`;
}

/**
 * How Windows draws the wallpaper right now: the fit chosen in
 * Settings > Personalisation > Background and the colour around the picture.
 * @returns {{fit: string, color: string}}
 */
function getLook() {
  return withWallpaperObject((call) => {
    const pos = [0];
    const color = [0];
    call('GetPosition', pos);
    call('GetBackgroundColor', color);
    const fit = Object.keys(POSITIONS).find((k) => POSITIONS[k] === pos[0]) || 'fill';
    return { fit, color: colorRefToHex(color[0]) };
  });
}

module.exports = { listMonitors, matchMonitor, setWallpaperForMonitor, reapplyWallpapers, getLook, colorRefToHex, parseGuid, POSITIONS };
