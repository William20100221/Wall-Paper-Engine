/*
 * Driftwall - Windows personalization app
 * Copyright (c) 2026 William (William20100221). Licensed under the MIT License.
 *
 * desktop-host.js - puts a normal app window *behind the desktop icons* so it
 * can act as a live wallpaper.
 *
 * How it works (this is a well-known, documented-by-the-community technique):
 *  1. Send the undocumented message 0x052C to "Progman" (the desktop window).
 *     This makes Explorer create a "WorkerW" window that sits between the
 *     wallpaper and the icon layer ("SHELLDLL_DefView").
 *  2. Find that WorkerW window.
 *  3. Re-parent our window into it with SetParent, so Windows draws it where
 *     the wallpaper normally is.
 *
 * Windows 11 24H2 changed the layout: the WorkerW is now a *child* of Progman.
 * In that case we parent to Progman and place our window just under the icon
 * layer in the z-order. Both layouts are handled below.
 */
'use strict';

const win32 = require('./win32');

/**
 * Finds the window our live wallpaper should live in.
 * @returns {{mode: string, parent: number, insertAfter: number}|null}
 */
function findWallpaperHost() {
  const { C } = win32;
  const progman = win32.FindWindowW('Progman', null);
  if (!progman) return null;

  // Ask Explorer to spawn the WorkerW layer. The two parameter variants cover
  // different Windows builds; sending both is harmless.
  const out = [0];
  win32.SendMessageTimeoutW(progman, 0x052c, 0xd, 0x1, C.SMTO_NORMAL, 1000, out);
  win32.SendMessageTimeoutW(progman, 0x052c, 0, 0, C.SMTO_NORMAL, 1000, out);

  // Classic layout (Windows 10 and Windows 11 before 24H2): the WorkerW we
  // want is the top-level sibling that comes right after the window holding
  // SHELLDLL_DefView.
  let workerw = 0;
  win32.EnumWindows((top) => {
    const defView = win32.FindWindowExW(top, 0, 'SHELLDLL_DefView', null);
    if (defView) {
      workerw = win32.FindWindowExW(0, top, 'WorkerW', null);
      return false; // stop enumerating
    }
    return true;
  });
  if (workerw) return { mode: 'workerw', parent: workerw, insertAfter: 0 };

  // Windows 11 24H2+ layout: Progman > [SHELLDLL_DefView, WorkerW].
  const defView = win32.FindWindowExW(progman, 0, 'SHELLDLL_DefView', null);
  const childWorker = win32.FindWindowExW(progman, 0, 'WorkerW', null);
  if (defView && childWorker) return { mode: 'progman-24h2', parent: progman, insertAfter: defView };

  // Last resort: draw directly inside Progman.
  return { mode: 'progman', parent: progman, insertAfter: defView || 0 };
}

/** The virtual screen = the bounding box of all monitors, in physical pixels. */
function virtualScreenOrigin() {
  const { C } = win32;
  return { x: win32.GetSystemMetrics(C.SM_XVIRTUALSCREEN), y: win32.GetSystemMetrics(C.SM_YVIRTUALSCREEN) };
}

/**
 * Moves `hwnd` into the wallpaper layer and sizes it to `rect`.
 * @param {number} hwnd our window handle
 * @param {{x:number,y:number,width:number,height:number}} rect monitor bounds in physical pixels
 * @returns {string} which host layout was used (handy for diagnostics)
 */
function attachToDesktop(hwnd, rect) {
  if (!win32.available) throw new Error('Live wallpapers only work on Windows.');
  const { C } = win32;
  const host = findWallpaperHost();
  if (!host) throw new Error('Could not find the Windows desktop. Is Explorer running?');

  // Turn our popup window into a child window that never steals focus.
  let style = Number(win32.GetWindowLongPtrW(hwnd, C.GWL_STYLE));
  style = (style | C.WS_CHILD) & ~C.WS_POPUP;
  win32.SetWindowLongPtrW(hwnd, C.GWL_STYLE, style >>> 0);
  const ex = Number(win32.GetWindowLongPtrW(hwnd, C.GWL_EXSTYLE));
  win32.SetWindowLongPtrW(hwnd, C.GWL_EXSTYLE, (ex | C.WS_EX_TOOLWINDOW | C.WS_EX_NOACTIVATE) >>> 0);

  win32.SetParent(hwnd, host.parent);

  // Child window coordinates are relative to the host, whose top-left corner
  // is the top-left of the whole virtual screen (which can be negative when a
  // monitor sits left of / above the main one).
  const origin = virtualScreenOrigin();
  const x = rect.x - origin.x;
  const y = rect.y - origin.y;
  let flags = C.SWP_NOACTIVATE | C.SWP_SHOWWINDOW;
  if (!host.insertAfter) flags |= C.SWP_NOZORDER;
  win32.SetWindowPos(hwnd, host.insertAfter, x, y, rect.width, rect.height, flags);
  win32.ShowWindow(hwnd, C.SW_SHOWNOACTIVATE);
  return host.mode;
}

/** Handle of the desktop window; changes when Explorer restarts. */
function desktopSignature() {
  if (!win32.available) return 0;
  return win32.FindWindowW('Progman', null);
}

module.exports = { findWallpaperHost, attachToDesktop, desktopSignature };
