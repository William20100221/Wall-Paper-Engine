/*
 * Driftwall - Windows personalization app
 * Copyright (c) 2026 William (William20100221). Licensed under the MIT License.
 *
 * desktop-host.js - puts a normal app window *behind the desktop icons* so it
 * can act as a live wallpaper.
 *
 * How it works (a well-known technique used by live wallpaper apps):
 *  1. Send the undocumented message 0x052C to "Progman" (the desktop window).
 *     This makes Explorer create a "WorkerW" window that sits between the
 *     wallpaper and the icon layer ("SHELLDLL_DefView").
 *  2. Find that WorkerW window.
 *  3. Re-parent our window into it with SetParent, so Windows draws it where
 *     the wallpaper normally is.
 *
 * Windows 11 24H2 changed the layout: the WorkerW is now a *child* of Progman.
 * There ("modern" method) we parent to Progman, make our window layered (24H2
 * only composes layered children correctly there) and place it just under the
 * icon layer in the z-order.
 *
 * The user can force either method in Settings > Troubleshooting if the
 * automatic choice is wrong on their PC.
 */
'use strict';

const os = require('node:os');
const win32 = require('./win32');

/** Windows build number, e.g. 22631 (23H2) or 26100 (24H2). */
function windowsBuild() {
  const parts = os.release().split('.');
  return Number(parts[2]) || 0;
}

/** Asks Explorer to create the WorkerW layer behind the icons. */
function spawnWorkerW(progman) {
  const { C } = win32;
  const out = [0];
  // The two parameter variants cover different Windows builds; both are harmless.
  win32.SendMessageTimeoutW(progman, 0x052c, 0xd, 0x1, C.SMTO_NORMAL, 1000, out);
  win32.SendMessageTimeoutW(progman, 0x052c, 0, 0, C.SMTO_NORMAL, 1000, out);
}

/**
 * Finds the window our live wallpaper should live in.
 * @param {'auto'|'classic'|'modern'} preferred
 * @returns {{mode: string, parent: number, insertAfter: number}|null}
 */
function findWallpaperHost(preferred = 'auto') {
  const progman = win32.FindWindowW('Progman', null);
  if (!progman) return null;
  spawnWorkerW(progman);

  // Classic layout (Windows 10 and Windows 11 before 24H2): the WorkerW we
  // want is the top-level sibling right after the window holding SHELLDLL_DefView.
  let classic = 0;
  if (preferred !== 'modern') {
    win32.EnumWindows((top) => {
      if (win32.FindWindowExW(top, 0, 'SHELLDLL_DefView', null)) {
        classic = win32.FindWindowExW(0, top, 'WorkerW', null);
        return false; // stop enumerating
      }
      return true;
    });
  }
  if (classic) return { mode: 'classic', parent: classic, insertAfter: 0 };

  // Windows 11 24H2+ layout: Progman > [SHELLDLL_DefView, WorkerW].
  // (Also the fallback when "classic" was forced but isn't available.)
  const defView = win32.FindWindowExW(progman, 0, 'SHELLDLL_DefView', null);
  return { mode: 'modern', parent: progman, insertAfter: defView || 0 };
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
 * @param {'auto'|'classic'|'modern'} preferred which method to use
 * @returns {string} the method that was used ("classic" or "modern")
 */
function attachToDesktop(hwnd, rect, preferred = 'auto') {
  if (!win32.available) throw new Error('Live wallpapers only work on Windows.');
  const { C } = win32;
  const host = findWallpaperHost(preferred);
  if (!host) throw new Error('Could not find the Windows desktop. Is Explorer running?');

  // Turn our popup window into a child window that never steals focus.
  let style = Number(win32.GetWindowLongPtrW(hwnd, C.GWL_STYLE));
  style = (style | C.WS_CHILD) & ~C.WS_POPUP;
  win32.SetWindowLongPtrW(hwnd, C.GWL_STYLE, style >>> 0);
  let ex = Number(win32.GetWindowLongPtrW(hwnd, C.GWL_EXSTYLE)) | C.WS_EX_TOOLWINDOW | C.WS_EX_NOACTIVATE;
  if (host.mode === 'modern') ex |= C.WS_EX_LAYERED;
  win32.SetWindowLongPtrW(hwnd, C.GWL_EXSTYLE, ex >>> 0);
  if (host.mode === 'modern') win32.SetLayeredWindowAttributes(hwnd, 0, 255, C.LWA_ALPHA);

  win32.SetParent(hwnd, host.parent);
  if (win32.GetParent(hwnd) !== host.parent) {
    throw new Error(`Windows did not accept the live wallpaper window (${host.mode} method).`);
  }

  // Child window coordinates are relative to the host, whose top-left corner
  // is the top-left of the whole virtual screen (which can be negative when a
  // monitor sits left of / above the main one).
  const origin = virtualScreenOrigin();
  let flags = C.SWP_NOACTIVATE | C.SWP_SHOWWINDOW;
  if (!host.insertAfter) flags |= C.SWP_NOZORDER;
  win32.SetWindowPos(hwnd, host.insertAfter, rect.x - origin.x, rect.y - origin.y, rect.width, rect.height, flags);
  win32.ShowWindow(hwnd, C.SW_SHOWNOACTIVATE);
  return host.mode;
}

/** Handle of the desktop window; changes when Explorer restarts. */
function desktopSignature() {
  if (!win32.available) return 0;
  return win32.FindWindowW('Progman', null);
}

module.exports = { findWallpaperHost, attachToDesktop, desktopSignature, windowsBuild };
