/*
 * Driftwall - Windows personalization app
 * Copyright (c) 2026 William (William20100221). Licensed under the MIT License.
 *
 * lockscreen.js - sets the picture on the Windows lock screen.
 *
 * Windows exposes this through a WinRT API (Windows.System.UserProfile.
 * LockScreen). The simplest way to reach WinRT without native code is the
 * Windows PowerShell 5.1 that ships with every copy of Windows 10 and 11. The
 * script is fixed; the picture path is passed in an environment variable, so
 * names with spaces, quotes or non-English characters are always safe.
 */
'use strict';

const path = require('node:path');
const { execFile } = require('node:child_process');

const SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$methods = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 }
$asTaskOp = $methods | Where-Object { $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' } | Select-Object -First 1
$asTaskAction = $methods | Where-Object { $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction' } | Select-Object -First 1
[Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime] | Out-Null
[Windows.System.UserProfile.LockScreen,Windows.System.UserProfile,ContentType=WindowsRuntime] | Out-Null
$task = $asTaskOp.MakeGenericMethod([Windows.Storage.StorageFile]).Invoke($null, @([Windows.Storage.StorageFile]::GetFileFromPathAsync($env:DRIFTWALL_LOCK_IMAGE)))
$task.Wait(-1) | Out-Null
$file = $task.Result
$task2 = $asTaskAction.Invoke($null, @([Windows.System.UserProfile.LockScreen]::SetImageFileAsync($file)))
$task2.Wait(-1) | Out-Null
'ok'
`;

/** PowerShell's -EncodedCommand wants the script as base64 UTF-16LE. */
function encodedScript() {
  return Buffer.from(SCRIPT, 'utf16le').toString('base64');
}

/**
 * @param {string} file absolute path to a .jpg / .png / .bmp picture
 * @returns {Promise<void>}
 */
function setLockScreenImage(file) {
  if (process.platform !== 'win32') return Promise.reject(new Error('The lock screen can only be changed on Windows.'));
  const exe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return new Promise((resolve, reject) => {
    execFile(exe, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodedScript()], {
      windowsHide: true,
      timeout: 30000,
      env: { ...process.env, DRIFTWALL_LOCK_IMAGE: path.resolve(file) },
    }, (err, stdout, stderr) => {
      if (!err && /ok/.test(stdout)) return resolve();
      const detail = String(stderr || (err && err.message) || '').split(/\r?\n/).find((l) => l.trim()) || 'unknown error';
      reject(new Error(`Windows did not accept the lock screen picture (${detail.trim().slice(0, 160)}). If your lock screen is managed by your school or work, this may be blocked.`));
    });
  });
}

module.exports = { setLockScreenImage, SCRIPT, encodedScript };
