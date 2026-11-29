/*
 * Driftwall - Windows personalization app
 * Copyright (c) 2026 William (William20100221). Licensed under the MIT License.
 *
 * live-preload.js - lets a live wallpaper window receive play/pause/options
 * commands from the main process. It exposes nothing else.
 */
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('liveHost', {
  onCommand: (fn) => ipcRenderer.on('live:command', (_e, cmd) => fn(cmd)),
});
