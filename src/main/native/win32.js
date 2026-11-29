/*
 * Driftwall - Windows personalization app
 * Copyright (c) 2026 William (William20100221). Licensed under the MIT License.
 *
 * win32.js - thin bindings to the few Windows APIs Driftwall needs.
 *
 * We use koffi (a pure FFI library with prebuilt binaries) so no C++ build
 * tools are required. Every function here is a direct call into user32.dll.
 * On non-Windows systems (for example when running tests on Linux) the module
 * exports `available: false` and stub functions, so the rest of the app can
 * still load.
 */
'use strict';

const isWindows = process.platform === 'win32';

// ---- Constants (values from the Windows SDK headers) ----------------------
const C = {
  SPI_GETDESKWALLPAPER: 0x0073,
  SPI_SETDESKWALLPAPER: 0x0014,
  SPI_SETCURSORS: 0x0057,
  SPIF_UPDATEINIFILE: 0x01,
  SPIF_SENDCHANGE: 0x02,
  SMTO_NORMAL: 0x0000,
  SMTO_ABORTIFHUNG: 0x0002,
  HWND_BROADCAST: 0xffff,
  WM_SETTINGCHANGE: 0x001a,
  SWP_NOSIZE: 0x0001,
  SWP_NOMOVE: 0x0002,
  SWP_NOZORDER: 0x0004,
  SWP_NOACTIVATE: 0x0010,
  SWP_SHOWWINDOW: 0x0040,
  SW_HIDE: 0,
  SW_SHOWNOACTIVATE: 4,
  GWL_STYLE: -16,
  GWL_EXSTYLE: -20,
  WS_CHILD: 0x40000000,
  WS_POPUP: 0x80000000,
  WS_EX_TOOLWINDOW: 0x00000080,
  WS_EX_NOACTIVATE: 0x08000000,
  WS_EX_LAYERED: 0x00080000,
  LWA_ALPHA: 0x2,
  SM_XVIRTUALSCREEN: 76,
  SM_YVIRTUALSCREEN: 77,
  SM_CXVIRTUALSCREEN: 78,
  SM_CYVIRTUALSCREEN: 79,
};

function unsupported() {
  throw new Error('This feature only works on Windows.');
}

let api = {
  available: false,
  C,
  FindWindowW: unsupported,
  FindWindowExW: unsupported,
  EnumWindows: unsupported,
  SendMessageTimeoutW: unsupported,
  SendMessageTimeoutStrW: unsupported,
  SetParent: unsupported,
  GetParent: unsupported,
  SetWindowPos: unsupported,
  ShowWindow: unsupported,
  GetWindowLongPtrW: unsupported,
  SetWindowLongPtrW: unsupported,
  SystemParametersInfoStrW: unsupported,
  SystemParametersInfoPtrW: unsupported,
  GetSystemMetrics: unsupported,
  GetForegroundWindow: unsupported,
  GetWindowRect: unsupported,
  GetClassName: unsupported,
  IsWindow: unsupported,
  IsZoomed: unsupported,
  GetCursorPos: unsupported,
  SetLayeredWindowAttributes: unsupported,
  getCurrentWallpaper: unsupported,
};

if (isWindows) {
  // koffi is only required on Windows; it is listed in asarUnpack so the
  // native .node file can be loaded from the packaged app.
  const koffi = require('koffi');
  const user32 = koffi.load('user32.dll');

  // Window handles are plain integers for our purposes. Treating them as
  // intptr_t (instead of opaque pointers) makes comparing them trivial.
  koffi.alias('HWND', 'intptr_t');

  // Windows' LONG is always 32-bit, so we spell it int32_t (C's `long` is
  // 64-bit on Linux, where the tests run).
  const RECT = koffi.struct('RECT', { left: 'int32_t', top: 'int32_t', right: 'int32_t', bottom: 'int32_t' });
  const EnumWindowsProc = koffi.proto('bool __stdcall EnumWindowsProc(HWND hwnd, intptr_t lParam)');

  const FindWindowW = user32.func('HWND __stdcall FindWindowW(str16 cls, str16 name)');
  const FindWindowExW = user32.func('HWND __stdcall FindWindowExW(HWND parent, HWND after, str16 cls, str16 name)');
  const EnumWindowsRaw = user32.func('bool __stdcall EnumWindows(EnumWindowsProc *cb, intptr_t lParam)');
  const SendMessageTimeoutW = user32.func(
    'intptr_t __stdcall SendMessageTimeoutW(HWND hwnd, uint32_t msg, uintptr_t wParam, intptr_t lParam, uint32_t flags, uint32_t timeout, _Out_ uintptr_t *result)'
  );
  // Same function, but lParam is a UTF-16 string (used for WM_SETTINGCHANGE).
  const SendMessageTimeoutStrW = user32.func(
    'SendMessageTimeoutW',
    'intptr_t',
    ['HWND', 'uint32_t', 'uintptr_t', 'str16', 'uint32_t', 'uint32_t', koffi.out(koffi.pointer('uintptr_t'))]
  );
  const SetParent = user32.func('HWND __stdcall SetParent(HWND child, HWND parent)');
  const GetParent = user32.func('HWND __stdcall GetParent(HWND hwnd)');
  const SetWindowPos = user32.func('bool __stdcall SetWindowPos(HWND hwnd, HWND after, int x, int y, int cx, int cy, uint32_t flags)');
  const ShowWindow = user32.func('bool __stdcall ShowWindow(HWND hwnd, int cmd)');
  const GetWindowLongPtrW = user32.func('intptr_t __stdcall GetWindowLongPtrW(HWND hwnd, int index)');
  const SetWindowLongPtrW = user32.func('intptr_t __stdcall SetWindowLongPtrW(HWND hwnd, int index, intptr_t value)');
  const SystemParametersInfoStrW = user32.func(
    'SystemParametersInfoW', 'bool', ['uint32_t', 'uint32_t', 'str16', 'uint32_t']
  );
  const SystemParametersInfoPtrW = user32.func(
    'SystemParametersInfoW', 'bool', ['uint32_t', 'uint32_t', 'void *', 'uint32_t']
  );
  const GetSystemMetrics = user32.func('int __stdcall GetSystemMetrics(int index)');
  const GetForegroundWindow = user32.func('HWND __stdcall GetForegroundWindow()');
  const GetWindowRectRaw = user32.func('bool __stdcall GetWindowRect(HWND hwnd, _Out_ RECT *rect)');
  const GetClassNameW = user32.func('int __stdcall GetClassNameW(HWND hwnd, void *buf, int max)');
  const IsWindow = user32.func('bool __stdcall IsWindow(HWND hwnd)');
  const IsZoomed = user32.func('bool __stdcall IsZoomed(HWND hwnd)');
  const POINT = koffi.struct('POINT', { x: 'int32_t', y: 'int32_t' });
  const GetCursorPosRaw = user32.func('bool __stdcall GetCursorPos(_Out_ POINT *point)');
  const SetLayeredWindowAttributes = user32.func('bool __stdcall SetLayeredWindowAttributes(HWND hwnd, uint32_t key, uint8_t alpha, uint32_t flags)');
  void POINT;

  api = {
    available: true,
    C,
    FindWindowW,
    FindWindowExW,
    /** Calls fn(hwnd) for every top-level window. Return false from fn to stop. */
    EnumWindows(fn) {
      // A "transient" callback is enough: EnumWindows only calls it while running.
      return EnumWindowsRaw((hwnd) => fn(hwnd) !== false, 0);
    },
    SendMessageTimeoutW,
    SendMessageTimeoutStrW,
    SetParent,
    GetParent,
    SetWindowPos,
    ShowWindow,
    GetWindowLongPtrW,
    SetWindowLongPtrW,
    SystemParametersInfoStrW,
    SystemParametersInfoPtrW,
    GetSystemMetrics,
    GetForegroundWindow,
    IsWindow,
    IsZoomed,
    SetLayeredWindowAttributes,
    /** Mouse position in physical screen pixels, or null. */
    GetCursorPos() {
      const p = {};
      return GetCursorPosRaw(p) ? p : null;
    },
    GetWindowRect(hwnd) {
      const rect = {};
      return GetWindowRectRaw(hwnd, rect) ? rect : null;
    },
    GetClassName(hwnd) {
      const buf = Buffer.alloc(512);
      const len = GetClassNameW(hwnd, buf, 256);
      return len > 0 ? buf.toString('utf16le', 0, len * 2) : '';
    },
    /** Returns the path of the wallpaper Windows is currently showing. */
    getCurrentWallpaper() {
      const buf = Buffer.alloc(1040); // MAX_PATH (260) UTF-16 chars, generously sized
      if (!SystemParametersInfoPtrW(C.SPI_GETDESKWALLPAPER, 520, buf, 0)) return '';
      const text = buf.toString('utf16le');
      const end = text.indexOf('\0');
      return end >= 0 ? text.slice(0, end) : text;
    },
  };
  void RECT;
}

/** Converts the Buffer from BrowserWindow.getNativeWindowHandle() into an HWND number. */
function hwndFromBuffer(buf) {
  if (buf.length >= 8) return Number(buf.readBigUInt64LE(0));
  return buf.readUInt32LE(0);
}

module.exports = { ...api, hwndFromBuffer, isWindows };
