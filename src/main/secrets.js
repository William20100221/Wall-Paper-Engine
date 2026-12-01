/*
 * Driftwall - Windows personalization app
 * Copyright (c) 2026 William (William20100221). Licensed under the MIT License.
 *
 * secrets.js - keeps AI API keys and the Google sign-in safe on this computer.
 *
 * Keys are encrypted with Electron's safeStorage, which on Windows uses DPAPI:
 * only your Windows account on this PC can decrypt them. They are stored in
 * %APPDATA%\Driftwall\secrets.json (AI keys) and calendar-secrets.json (the
 * Google sign-in), never inside the project folder, never in git, and are only
 * ever sent to the service they belong to.
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');

class SecretStore {
  /**
   * @param {string} dir folder to store the file in
   * @param {{isEncryptionAvailable(): boolean, encryptString(s: string): Buffer, decryptString(b: Buffer): string}} safeStorage
   * @param {string} [fileName] secrets.json for AI keys; the calendar sign-in uses its own file
   */
  constructor(dir, safeStorage, fileName = 'secrets.json') {
    this.file = path.join(dir, fileName);
    this.safeStorage = safeStorage;
    this.memory = {}; // used if encryption is unavailable: kept for this session only
    try {
      this.data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch {
      this.data = {};
    }
  }

  canPersist() {
    try {
      return this.safeStorage.isEncryptionAvailable();
    } catch {
      return false;
    }
  }

  /** Saves (or with an empty value, deletes) the key for a provider. */
  set(provider, value) {
    value = String(value || '').trim();
    delete this.memory[provider];
    delete this.data[provider];
    if (value) {
      if (this.canPersist()) {
        this.data[provider] = this.safeStorage.encryptString(value).toString('base64');
      } else {
        this.memory[provider] = value;
      }
    }
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.file);
    return this.status();
  }

  get(provider) {
    if (this.memory[provider]) return this.memory[provider];
    const enc = this.data[provider];
    if (!enc) return '';
    try {
      return this.safeStorage.decryptString(Buffer.from(enc, 'base64'));
    } catch {
      return ''; // e.g. copied from another PC: DPAPI can't decrypt it
    }
  }

  /**
   * What the UI is allowed to know: whether a key exists and its last four
   * characters. The full key never goes back to the window.
   */
  status() {
    const out = {};
    for (const provider of new Set([...Object.keys(this.data), ...Object.keys(this.memory)])) {
      const key = this.get(provider);
      if (key) out[provider] = { saved: true, hint: `••••${key.slice(-4)}`, persistent: !this.memory[provider] };
    }
    return out;
  }
}

module.exports = { SecretStore };
