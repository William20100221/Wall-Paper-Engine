/*
 * Driftwall - Windows personalization app
 * Copyright (c) 2026 William (William20100221). Licensed under the MIT License.
 *
 * cursors.js - changes the Windows mouse pointers.
 *
 * Windows keeps one registry value per pointer "role" (normal arrow, text
 * beam, link hand, busy...) under HKCU\Control Panel\Cursors. We write the
 * file paths there and then ask Windows to reload them with
 * SystemParametersInfo(SPI_SETCURSORS). Before the first change we save the
 * user's original values so they can always go back.
 */
'use strict';

const path = require('node:path');
const win32 = require('./native/win32');
const registry = require('./native/registry');

const CURSORS_KEY = 'HKCU\\Control Panel\\Cursors';

/**
 * Every pointer role Windows supports, in the order Windows' own
 * "Mouse Properties" dialog and install.inf files list them.
 */
const ROLES = [
  { id: 'Arrow', label: 'Normal select', hotspot: 'top-left' },
  { id: 'Help', label: 'Help select', hotspot: 'top-left' },
  { id: 'AppStarting', label: 'Working in background', hotspot: 'top-left' },
  { id: 'Wait', label: 'Busy', hotspot: 'center' },
  { id: 'Crosshair', label: 'Precision select', hotspot: 'center' },
  { id: 'IBeam', label: 'Text select', hotspot: 'center' },
  { id: 'NWPen', label: 'Handwriting', hotspot: 'bottom-left' },
  { id: 'No', label: 'Unavailable', hotspot: 'center' },
  { id: 'SizeNS', label: 'Vertical resize', hotspot: 'center' },
  { id: 'SizeWE', label: 'Horizontal resize', hotspot: 'center' },
  { id: 'SizeNWSE', label: 'Diagonal resize 1', hotspot: 'center' },
  { id: 'SizeNESW', label: 'Diagonal resize 2', hotspot: 'center' },
  { id: 'SizeAll', label: 'Move', hotspot: 'center' },
  { id: 'UpArrow', label: 'Alternate select', hotspot: 'top-center' },
  { id: 'Hand', label: 'Link select', hotspot: 'top-tip' },
  { id: 'Pin', label: 'Location select', hotspot: 'bottom-center' },
  { id: 'Person', label: 'Person select', hotspot: 'top-left' },
];
const ROLE_IDS = ROLES.map((r) => r.id);

/** Words commonly found in cursor-pack file names, mapped to roles. */
const NAME_HINTS = [
  // Specific names first; the generic "arrow/normal/select" match comes last.
  [/help|question/, 'Help'],
  [/working|appstart|background|progress/, 'AppStarting'],
  [/busy|wait|loading|hourglass/, 'Wait'],
  [/precision|cross/, 'Crosshair'],
  [/text|ibeam|beam/, 'IBeam'],
  [/handwrit|(^|[^a-z])pen([^a-z]|$)/, 'NWPen'],
  [/unavail|(^|[^a-z])no([^a-z]|$)|forbid|denied/, 'No'],
  [/vert|sizens|(^|[^a-z])ns([^a-z]|$)|updown/, 'SizeNS'],
  [/horz|horiz|sizewe|(^|[^a-z])we([^a-z]|$)|leftright/, 'SizeWE'],
  [/dgn1|diag[a-z ]*1|nwse/, 'SizeNWSE'],
  [/dgn2|diag[a-z ]*2|nesw/, 'SizeNESW'],
  [/move|sizeall|(^|[^a-z])all([^a-z]|$)/, 'SizeAll'],
  [/alternate|uparrow|(^|[^a-z])up([^a-z]|$)/, 'UpArrow'],
  [/link|hand/, 'Hand'],
  [/(^|[^a-z])pin([^a-z]|$)|location/, 'Pin'],
  [/person/, 'Person'],
  [/(^|[^a-z])(arrow|normal|pointer|default|select)([^a-z]|$)/, 'Arrow'],
];

/** Guesses which role a cursor file is for, from its file name. */
function guessRole(fileName) {
  const base = path.basename(fileName).toLowerCase().replace(/\.(cur|ani)$/, '');
  for (const [re, role] of NAME_HINTS) if (re.test(base)) return role;
  return null;
}

/**
 * Reads a cursor pack's install.inf (the standard format most packs ship
 * with) and returns { name, files: { Arrow: 'Normal.ani', ... } }.
 */
function parseInstallInf(text) {
  const sections = {};
  let current = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/;.*$/, '').trim();
    if (!line) continue;
    const sec = line.match(/^\[(.+)\]$/);
    if (sec) { current = sec[1].toLowerCase(); sections[current] = []; continue; }
    if (current) sections[current].push(line);
  }
  // [Strings] holds variables like: pointer = "Normal.ani"
  const vars = {};
  for (const line of sections.strings || []) {
    const m = line.match(/^([^=]+?)\s*=\s*"?(.*?)"?$/);
    if (m) vars[m[1].trim().toLowerCase()] = m[2];
  }
  const expand = (s) => s.replace(/%([^%]+)%/g, (all, v) => (v.toLowerCase() in vars ? vars[v.toLowerCase()] : all));

  // [Scheme.Reg] lists all cursor paths, comma separated, in ROLES order.
  const files = {};
  const schemeLine = (sections['scheme.reg'] || []).find((l) => /schemes/i.test(l));
  if (schemeLine) {
    const quoted = [...schemeLine.matchAll(/"([^"]*)"/g)].map((m) => m[1]);
    const list = expand(quoted[quoted.length - 1] || '');
    list.split(',').forEach((entry, i) => {
      const file = path.win32.basename(expand(entry.trim()));
      if (file && ROLE_IDS[i] && /\.(cur|ani)$/i.test(file)) files[ROLE_IDS[i]] = file;
    });
  }
  const name = vars.scheme_name || vars.schemename || vars.name || '';
  return { name, files };
}

/** Reads the current cursor values so we can restore them later. */
async function readCurrentScheme() {
  const values = await registry.queryKey(CURSORS_KEY);
  const scheme = {};
  for (const id of [...ROLE_IDS, '']) {
    if (values[id]) scheme[id] = values[id].data;
  }
  if (values.CursorBaseSize) scheme.CursorBaseSize = values.CursorBaseSize.data;
  return scheme;
}

/** Tells Windows to reload the pointer files from the registry. */
function reloadCursors() {
  const { SPI_SETCURSORS, SPIF_UPDATEINIFILE, SPIF_SENDCHANGE } = win32.C;
  win32.SystemParametersInfoPtrW(SPI_SETCURSORS, 0, null, SPIF_UPDATEINIFILE | SPIF_SENDCHANGE);
}

function requireWindows() {
  if (!win32.available) throw new Error('Changing the cursor only works on Windows.');
}

/**
 * Applies a set of cursor files.
 * @param {Record<string,string>} files role id -> absolute .cur/.ani path.
 *   Roles left out are reset to the Windows default.
 * @param {string} schemeName shown in Windows' Mouse settings
 */
async function applyCursorSet(files, schemeName = 'Driftwall') {
  requireWindows();
  for (const id of ROLE_IDS) {
    const file = files[id] ? path.resolve(files[id]) : '';
    await registry.setValue(CURSORS_KEY, id, 'REG_EXPAND_SZ', file);
  }
  await registry.setDefault(CURSORS_KEY, 'REG_SZ', schemeName);
  reloadCursors();
}

/** Puts back exactly what the user had before Driftwall changed anything. */
async function restoreScheme(scheme) {
  requireWindows();
  for (const id of ROLE_IDS) {
    await registry.setValue(CURSORS_KEY, id, 'REG_EXPAND_SZ', scheme[id] || '');
  }
  await registry.setDefault(CURSORS_KEY, 'REG_SZ', scheme[''] || '');
  // No size in the backup means the user never changed it: that is 32, the
  // normal size. Skipping it would keep a size Driftwall set (say 96).
  await registry.setValue(CURSORS_KEY, 'CursorBaseSize', 'REG_DWORD', scheme.CursorBaseSize || 32);
  reloadCursors();
}

/** The files Windows' own "Windows Default" scheme uses (empty = built in). */
const WINDOWS_DEFAULT = {
  '': 'Windows Default',
  Arrow: '%SystemRoot%\\cursors\\aero_arrow.cur',
  Help: '%SystemRoot%\\cursors\\aero_helpsel.cur',
  AppStarting: '%SystemRoot%\\cursors\\aero_working.ani',
  Wait: '%SystemRoot%\\cursors\\aero_busy.ani',
  Crosshair: '',
  IBeam: '',
  NWPen: '%SystemRoot%\\cursors\\aero_pen.cur',
  No: '%SystemRoot%\\cursors\\aero_unavail.cur',
  SizeNS: '%SystemRoot%\\cursors\\aero_ns.cur',
  SizeWE: '%SystemRoot%\\cursors\\aero_ew.cur',
  SizeNWSE: '%SystemRoot%\\cursors\\aero_nwse.cur',
  SizeNESW: '%SystemRoot%\\cursors\\aero_nesw.cur',
  SizeAll: '%SystemRoot%\\cursors\\aero_move.cur',
  UpArrow: '%SystemRoot%\\cursors\\aero_up.cur',
  Hand: '%SystemRoot%\\cursors\\aero_link.cur',
  Pin: '%SystemRoot%\\cursors\\aero_pin.cur',
  Person: '%SystemRoot%\\cursors\\aero_person.cur',
  CursorBaseSize: 32,
};

/** Resets every pointer to the standard Windows look and size. */
async function resetToWindowsDefault() {
  await restoreScheme(WINDOWS_DEFAULT);
}

/**
 * Sets the pointer size (32 = normal, up to 256). Works on Windows 10 1903+
 * which reads CursorBaseSize when the cursors are reloaded.
 */
async function setCursorSize(px) {
  requireWindows();
  const size = Math.max(32, Math.min(256, Math.round(px / 16) * 16));
  await registry.setValue(CURSORS_KEY, 'CursorBaseSize', 'REG_DWORD', size);
  reloadCursors();
  return size;
}

module.exports = {
  ROLES,
  ROLE_IDS,
  WINDOWS_DEFAULT,
  guessRole,
  parseInstallInf,
  readCurrentScheme,
  applyCursorSet,
  restoreScheme,
  resetToWindowsDefault,
  setCursorSize,
};
