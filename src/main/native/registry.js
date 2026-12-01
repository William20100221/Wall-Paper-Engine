/*
 * Driftwall - Windows personalization app
 * Copyright (c) 2026 William (William20100221). Licensed under the MIT License.
 *
 * registry.js - read and write per-user registry values.
 *
 * We call the Windows registry API (advapi32.dll) directly through koffi.
 * Everything is UTF-16, so paths with non-English characters (Chinese,
 * Japanese, accents...) are read and written exactly. Only
 * HKEY_CURRENT_USER is touched, so Driftwall never needs administrator rights.
 */
'use strict';

const isWindows = process.platform === 'win32';

const TYPES = { REG_SZ: 1, REG_EXPAND_SZ: 2, REG_BINARY: 3, REG_DWORD: 4 };
const TYPE_NAMES = Object.fromEntries(Object.entries(TYPES).map(([k, v]) => [v, k]));

/** Turns a JS value into the bytes the registry stores. */
function encodeValue(type, data) {
  switch (type) {
    case 'REG_SZ':
    case 'REG_EXPAND_SZ':
      return Buffer.from(`${String(data)}\0`, 'utf16le');
    case 'REG_DWORD': {
      const b = Buffer.alloc(4);
      b.writeUInt32LE(Number(data) >>> 0);
      return b;
    }
    case 'REG_BINARY':
      return Buffer.from(data);
    default:
      throw new Error(`Unsupported registry type ${type}`);
  }
}

/** Turns stored registry bytes back into a JS value. */
function decodeValue(typeId, buf) {
  const type = TYPE_NAMES[typeId] || `REG_${typeId}`;
  if (typeId === TYPES.REG_SZ || typeId === TYPES.REG_EXPAND_SZ) {
    let text = buf.toString('utf16le');
    const end = text.indexOf('\0');
    if (end >= 0) text = text.slice(0, end);
    return { type, data: text };
  }
  if (typeId === TYPES.REG_DWORD) return { type, data: buf.length >= 4 ? buf.readUInt32LE(0) : 0 };
  return { type, data: Buffer.from(buf) };
}

/** "HKCU\\Control Panel\\Cursors" -> "Control Panel\\Cursors" (only HKCU is allowed). */
function subKeyOf(key) {
  const m = /^(HKCU|HKEY_CURRENT_USER)\\(.+)$/i.exec(key);
  if (!m) throw new Error(`Driftwall only changes HKEY_CURRENT_USER keys (got ${key}).`);
  return m[2];
}

let api = null;
function native() {
  if (!isWindows) throw new Error('The registry only exists on Windows.');
  if (api) return api;
  const koffi = require('koffi');
  const advapi = koffi.load('advapi32.dll');
  koffi.alias('HKEY', 'intptr_t');
  api = {
    RegCreateKeyExW: advapi.func('int32_t __stdcall RegCreateKeyExW(HKEY key, str16 sub, uint32_t reserved, str16 cls, uint32_t options, uint32_t sam, void *sec, _Out_ HKEY *result, _Out_ uint32_t *disposition)'),
    RegOpenKeyExW: advapi.func('int32_t __stdcall RegOpenKeyExW(HKEY key, str16 sub, uint32_t options, uint32_t sam, _Out_ HKEY *result)'),
    RegSetValueExW: advapi.func('int32_t __stdcall RegSetValueExW(HKEY key, str16 name, uint32_t reserved, uint32_t type, void *data, uint32_t size)'),
    RegEnumValueW: advapi.func('int32_t __stdcall RegEnumValueW(HKEY key, uint32_t index, void *name, _Inout_ uint32_t *nameLen, void *reserved, _Out_ uint32_t *type, void *data, _Inout_ uint32_t *dataLen)'),
    RegCloseKey: advapi.func('int32_t __stdcall RegCloseKey(HKEY key)'),
  };
  return api;
}

// HKEY_CURRENT_USER is ((HKEY)(LONG)0x80000001), sign-extended on 64-bit Windows.
const HKCU = -0x7fffffff;
const KEY_READ = 0x20019;
const KEY_WRITE = 0x20006;
const ERROR_NO_MORE_ITEMS = 259;

function check(status, what) {
  if (status !== 0) throw new Error(`${what} failed (Windows error ${status}).`);
}

/**
 * Writes one value. `type` is REG_SZ, REG_EXPAND_SZ, REG_DWORD or REG_BINARY.
 * An empty name writes the key's default value. Missing keys are created.
 */
async function setValue(key, name, type, data) {
  const a = native();
  const out = [0];
  check(a.RegCreateKeyExW(HKCU, subKeyOf(key), 0, null, 0, KEY_WRITE, null, out, [0]), `Opening ${key}`);
  try {
    const bytes = encodeValue(type, data);
    check(a.RegSetValueExW(out[0], name || null, 0, TYPES[type], bytes, bytes.length), `Writing ${name || '(default)'}`);
  } finally {
    a.RegCloseKey(out[0]);
  }
}

/** Sets the default value of a key (shown as "(Default)" in regedit). */
async function setDefault(key, type, data) {
  await setValue(key, '', type, data);
}

/** Reads every value of a key as { name: { type, data } }. {} if the key doesn't exist. */
async function queryKey(key) {
  const a = native();
  const out = [0];
  if (a.RegOpenKeyExW(HKCU, subKeyOf(key), 0, KEY_READ, out) !== 0) return {};
  const values = {};
  try {
    const nameBuf = Buffer.alloc(16384 * 2);
    const dataBuf = Buffer.alloc(64 * 1024);
    // A key never has this many values; the limit only guards against looping forever.
    for (let i = 0; i < 16384; i++) {
      const nameLen = [16384];
      const dataLen = [dataBuf.length];
      const type = [0];
      const status = a.RegEnumValueW(out[0], i, nameBuf, nameLen, null, type, dataBuf, dataLen);
      if (status === ERROR_NO_MORE_ITEMS) break;
      if (status !== 0) continue; // e.g. a value too large for our buffer: skip it
      const name = nameBuf.toString('utf16le', 0, nameLen[0] * 2);
      values[name] = decodeValue(type[0], dataBuf.subarray(0, dataLen[0]));
    }
  } finally {
    a.RegCloseKey(out[0]);
  }
  return values;
}

module.exports = { setValue, setDefault, queryKey, encodeValue, decodeValue, subKeyOf, TYPES };
