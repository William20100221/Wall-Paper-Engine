/*
 * Driftwall - Windows personalization app
 * Copyright (c) 2026 William (William20100221). Licensed under the MIT License.
 *
 * media-helper.js - uses an invisible window to let Chromium decode pictures
 * Windows can't always use (WebP, AVIF) and to measure a wallpaper's colour.
 */
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { BrowserWindow } = require('electron');

let win = null;
let ready = null;
/** A picture or video that never finishes loading must not leave the app waiting forever. */
const TIMEOUT_MS = 20000;

function helperWindow() {
  if (win && !win.isDestroyed()) return ready;
  win = new BrowserWindow({
    show: false,
    width: 200,
    height: 200,
    // This hidden page only ever loads our own helper.html (never a website).
    // webSecurity is off so it may read the pixels of local pictures; with it
    // on, Chromium treats every file:// picture as "foreign" and blocks that.
    webPreferences: { contextIsolation: true, sandbox: true, backgroundThrottling: false, webSecurity: false },
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  ready = win.loadFile(path.join(__dirname, '..', 'helper', 'helper.html')).then(() => win, (err) => {
    dispose(); // try again with a fresh window next time
    throw err;
  });
  return ready;
}

async function run(fnName, ...args) {
  const w = await helperWindow();
  const code = `window.${fnName}(${args.map((a) => JSON.stringify(a)).join(',')})`;
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Reading that file took too long.')), TIMEOUT_MS);
  });
  try {
    return await Promise.race([w.webContents.executeJavaScript(code, true), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Converts a picture to a JPEG file in the temp folder and returns its path.
 * The file keeps the original name so the library shows a nice title.
 */
async function convertToJpegFile(file) {
  const dataUrl = await run('convertToJpeg', pathToFileURL(file).href);
  const base = path.basename(file, path.extname(file));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'driftwall-'));
  const out = path.join(dir, `${base}.jpg`);
  fs.writeFileSync(out, Buffer.from(dataUrl.split(',')[1], 'base64'));
  return out;
}

/** '#rrggbb' or null for a picture/video file. */
async function dominantColor(file, kind) {
  return run('dominantColor', pathToFileURL(file).href, kind);
}

function dispose() {
  if (win && !win.isDestroyed()) win.destroy();
  win = null;
}

module.exports = { convertToJpegFile, dominantColor, dispose };
