/*
 * Driftwall - Windows personalization app
 * Copyright (c) 2026 William (William20100221). Licensed under the MIT License.
 *
 * theme.js - switches Windows between light and dark mode.
 *
 * Windows stores the choice in two registry values (one for apps, one for the
 * taskbar/Start). After changing them we broadcast WM_SETTINGCHANGE with
 * "ImmersiveColorSet" so open apps and the taskbar update right away.
 */
'use strict';

const win32 = require('./native/win32');
const registry = require('./native/registry');

const PERSONALIZE_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize';

/** @param {'light'|'dark'} mode */
async function setWindowsTheme(mode) {
  if (!win32.available) throw new Error('Changing the Windows theme only works on Windows.');
  const light = mode === 'light' ? 1 : 0;
  await registry.setValue(PERSONALIZE_KEY, 'AppsUseLightTheme', 'REG_DWORD', light);
  await registry.setValue(PERSONALIZE_KEY, 'SystemUsesLightTheme', 'REG_DWORD', light);
  const { HWND_BROADCAST, WM_SETTINGCHANGE, SMTO_ABORTIFHUNG } = win32.C;
  win32.SendMessageTimeoutStrW(HWND_BROADCAST, WM_SETTINGCHANGE, 0, 'ImmersiveColorSet', SMTO_ABORTIFHUNG, 2000, [0]);
}

/** @returns {Promise<'light'|'dark'|null>} */
async function getWindowsTheme() {
  if (!win32.available) return null;
  const values = await registry.queryKey(PERSONALIZE_KEY);
  if (!values.AppsUseLightTheme) return null;
  return values.AppsUseLightTheme.data ? 'light' : 'dark';
}

module.exports = { setWindowsTheme, getWindowsTheme };
