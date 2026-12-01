/*
 * Driftwall - Windows personalization app
 * Copyright (c) 2026 William (William20100221). Licensed under the MIT License.
 *
 * preload.js - the only bridge between the UI and the rest of the app.
 *
 * The window runs with Node.js turned off (for safety). This script exposes a
 * small, fixed list of functions as `window.driftwall`. Every call returns a
 * Promise; failures are thrown as normal Errors with a readable message.
 */
'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

/** Calls the main process and unwraps { ok, value | error }. */
async function call(channel, ...args) {
  const res = await ipcRenderer.invoke(channel, ...args);
  if (!res || !res.ok) throw new Error(res?.error || 'Something went wrong.');
  return res.value;
}

contextBridge.exposeInMainWorld('driftwall', {
  getState: () => call('app:getState'),
  onState: (fn) => {
    const listener = (_e, state) => fn(state);
    ipcRenderer.on('state:changed', listener);
    return () => ipcRenderer.removeListener('state:changed', listener);
  },
  openDataFolder: () => call('app:openDataFolder'),
  openLog: () => call('app:openLog'),
  openExternal: (url) => call('app:openExternal', url),
  /** Real file path of a File from drag & drop or <input type=file>. */
  pathForFile: (file) => webUtils.getPathForFile(file),

  library: {
    pickFiles: (kind) => call('library:pickFiles', kind),
    pickCursorFolder: () => call('library:pickCursorFolder'),
    importPaths: (paths) => call('library:importPaths', paths),
    update: (id, patch) => call('library:update', id, patch),
    remove: (id) => call('library:remove', id),
  },
  wallpaper: {
    apply: (id, opts) => call('wallpaper:apply', id, opts),
    clearDisplay: (displayId) => call('wallpaper:clearDisplay', displayId),
    setFit: (fit) => call('wallpaper:setFit', fit),
    setLockScreen: (id) => call('wallpaper:setLockScreen', id),
  },
  live: {
    stop: () => call('live:stop'),
    pause: (paused) => call('live:pause', paused),
    restart: () => call('live:restart'),
    setOptions: (patch) => call('live:options', patch),
  },
  cursors: {
    applySet: (id) => call('cursors:applySet', id),
    saveSet: (set) => call('cursors:saveSet', set),
    removeSet: (id) => call('cursors:removeSet', id),
    resetDefault: () => call('cursors:resetDefault'),
    restoreBackup: () => call('cursors:restoreBackup'),
    setSize: (px) => call('cursors:setSize', px),
    createFromPixels: (data) => call('cursors:createFromPixels', data),
  },
  theme: {
    setWindows: (mode) => call('theme:setWindows', mode),
    getWindows: () => call('theme:getWindows'),
    setAccent: (opts) => call('windows:setAccent', opts),
  },
  settings: {
    update: (section, patch) => call('settings:update', section, patch),
  },
  automation: {
    nextSlide: () => call('automation:nextSlide'),
  },
  calendar: {
    saveClient: (data) => call('calendar:saveClient', data),
    importClientFile: () => call('calendar:importClientFile'),
    importClientText: (text) => call('calendar:importClientText', text),
    removeClient: () => call('calendar:removeClient'),
    signIn: () => call('calendar:signIn'),
    cancelSignIn: () => call('calendar:cancelSignIn'),
    signOut: () => call('calendar:signOut'),
    refresh: () => call('calendar:refresh'),
    setOptions: (patch) => call('calendar:setOptions', patch),
  },
  ai: {
    setKey: (provider, key) => call('secrets:set', provider, key),
    buildPrompt: (opts) => call('ai:buildPrompt', opts),
    generate: (opts) => call('ai:generate', opts),
    saveWallpaper: (opts) => call('ai:saveWallpaper', opts),
    clearHistory: () => call('ai:clearHistory'),
  },
});
