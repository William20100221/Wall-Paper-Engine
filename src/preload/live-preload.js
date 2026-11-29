/*
 * Driftwall - Windows personalization app
 * Copyright (c) 2026 William (William20100221). Licensed under the MIT License.
 *
 * live-preload.js - lets a live wallpaper window receive play/pause/options
 * commands from the main process, and report problems (like a video that
 * can't be played) back to it. It exposes nothing else.
 */
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('liveHost', {
  onCommand: (fn) => ipcRenderer.on('live:command', (_e, cmd) => fn(cmd)),
  report: (type, message) => ipcRenderer.send('live:report', { type: String(type), message: String(message || '') }),
});
