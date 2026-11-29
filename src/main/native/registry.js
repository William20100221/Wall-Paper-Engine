/*
 * Driftwall - Windows personalization app
 * Copyright (c) 2026 William (William20100221). Licensed under the MIT License.
 *
 * registry.js - read and write per-user registry values with the built-in
 * reg.exe tool. Only HKEY_CURRENT_USER keys are touched, so Driftwall never
 * needs administrator rights.
 */
'use strict';

const { execFile } = require('node:child_process');

/** Runs reg.exe and resolves with its standard output. */
function reg(args) {
  return new Promise((resolve, reject) => {
    execFile('reg.exe', args, { windowsHide: true, encoding: 'utf8' }, (err, stdout, stderr) => {
      if (err) {
        err.message = `reg ${args[0]} failed: ${(stderr || err.message).trim()}`;
        reject(err);
      } else {
        resolve(stdout);
      }
    });
  });
}

/**
 * Writes one value. `type` is REG_SZ, REG_EXPAND_SZ or REG_DWORD.
 * An empty string is allowed (used to reset cursors to the Windows default).
 */
async function setValue(key, name, type, data) {
  await reg(['add', key, '/v', name, '/t', type, '/d', String(data), '/f']);
}

/** Sets the default value of a key (shown as "(Default)" in regedit). */
async function setDefault(key, type, data) {
  await reg(['add', key, '/ve', '/t', type, '/d', String(data), '/f']);
}

/**
 * Parses `reg query` output into { name: { type, data } }.
 * Exported separately so it can be unit-tested without Windows.
 */
function parseQueryOutput(stdout) {
  const values = {};
  for (const line of stdout.split(/\r?\n/)) {
    // Lines look like: "    Arrow    REG_EXPAND_SZ    C:\path\arrow.cur"
    const m = line.match(/^\s{2,}(.*?)\s{2,}(REG_[A-Z_]+)\s{0,4}(.*)$/);
    if (!m) continue;
    let [, name, type, data] = m;
    if (name === '(Default)' || name === '(既定)') name = '';
    if (type === 'REG_DWORD') data = parseInt(data, 16);
    values[name] = { type, data };
  }
  return values;
}

/** Reads every value of a key. Resolves to {} if the key does not exist. */
async function queryKey(key) {
  try {
    return parseQueryOutput(await reg(['query', key]));
  } catch {
    return {};
  }
}

module.exports = { setValue, setDefault, queryKey, parseQueryOutput };
