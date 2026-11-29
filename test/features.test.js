/* Driftwall - Copyright (c) 2026 William (William20100221). MIT License. */
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const accent = require('../src/main/accent');
const { matchMonitor, parseGuid, POSITIONS } = require('../src/main/native/desktop-wallpaper');
const lockscreen = require('../src/main/lockscreen');
const { buildPrompt, CURSOR_ROLES } = require('../src/main/ai/prompts');
const { SettingsStore } = require('../src/main/settings');
const { Library, CONVERT_EXT, kindForFile } = require('../src/main/library');
const { buildAni, buildCur } = require('../src/main/curfile');

test('accent: palette has 8 shades with the accent in the middle', () => {
  const { shades, bytes } = accent.buildPalette('#0b84d8');
  assert.equal(shades.length, 8);
  assert.equal(bytes.length, 32);
  assert.equal(shades[3], '#0b84d8');
  assert.deepEqual([...bytes.subarray(12, 16)], [0x0b, 0x84, 0xd8, 0]);
  // lighter shades first, darker after
  const lum = (hex) => parseInt(hex.slice(1, 3), 16) + parseInt(hex.slice(3, 5), 16) + parseInt(hex.slice(5, 7), 16);
  assert.ok(lum(shades[0]) > lum(shades[1]) && lum(shades[1]) > lum(shades[3]) && lum(shades[3]) > lum(shades[6]));
});

test('accent: colours are made readable and packed the way Windows stores them', () => {
  assert.equal(accent.abgr([0x11, 0x22, 0x33]), 0xff332211);
  assert.equal(accent.argb([0x11, 0x22, 0x33]), 0xc4112233);
  // Very pale, very dark and grey colours are adjusted.
  for (const c of ['#fdfdff', '#050505', '#808080']) {
    const [r, g, b] = accent.parseHex(accent.normalizeAccent(c));
    const max = Math.max(r, g, b) / 255;
    const min = Math.min(r, g, b) / 255;
    const l = (max + min) / 2;
    assert.ok(l >= 0.33 && l <= 0.59, `${c} lightness ${l}`);
  }
  assert.throws(() => accent.parseHex('blue'));
});

test('per-monitor: picks the monitor that matches the screen', () => {
  const monitors = [
    { id: 'left', rect: { x: -1920, y: 0, width: 1920, height: 1080 } },
    { id: 'main', rect: { x: 0, y: 0, width: 2560, height: 1440 } },
  ];
  assert.equal(matchMonitor(monitors, { x: 0, y: 0, width: 2560, height: 1440 }).id, 'main');
  assert.equal(matchMonitor(monitors, { x: -1919, y: 1, width: 1920, height: 1080 }).id, 'left');
  assert.equal(matchMonitor([], { x: 0, y: 0, width: 1, height: 1 }), null);
  const g = parseGuid('{C2CF3110-460E-4fc1-B9D0-8A1C0C9CC4BD}');
  assert.equal(g.Data1, 0xc2cf3110);
  assert.equal(g.Data2, 0x460e);
  assert.deepEqual(g.Data4, [0xb9, 0xd0, 0x8a, 0x1c, 0x0c, 0x9c, 0xc4, 0xbd]);
  assert.equal(POSITIONS.fill, 4);
});

test('lock screen: fixed script, path passed separately', () => {
  const decoded = Buffer.from(lockscreen.encodedScript(), 'base64').toString('utf16le');
  assert.equal(decoded, lockscreen.SCRIPT);
  assert.match(lockscreen.SCRIPT, /\$env:DRIFTWALL_LOCK_IMAGE/);
  assert.match(lockscreen.SCRIPT, /IAsyncOperation`1/);
  if (process.platform !== 'win32') return assert.rejects(lockscreen.setLockScreenImage('x.jpg'), /only be changed on Windows/);
  return undefined;
});

test('AI: matching-set prompts describe each pointer and its click point', () => {
  const ibeam = buildPrompt({ kind: 'cursor', templateId: 'neon', role: 'IBeam' });
  assert.match(ibeam, /I-beam/);
  assert.match(ibeam, /perfectly centred/);
  assert.doesNotMatch(ibeam, /TOP-LEFT/);
  const hand = buildPrompt({ kind: 'cursor', templateId: 'flat', role: 'Hand', referenceMode: 'style' });
  assert.match(hand, /index finger/);
  assert.match(hand, /Match the art style/);
  const arrow = buildPrompt({ kind: 'cursor', templateId: 'flat' });
  assert.match(arrow, /TOP-LEFT/);
  // A subject typed by the user wins over the role's default.
  assert.match(buildPrompt({ kind: 'cursor', templateId: 'flat', role: 'Wait', subject: 'a spinning donut' }), /spinning donut/);
  assert.ok(CURSOR_ROLES.Wait.centred);
});

test('settings: new sections get defaults and set() replaces a section', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dw-'));
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ live: { muted: false } }));
  const store = new SettingsStore(dir);
  const s = store.get();
  assert.equal(s.live.muted, false);
  assert.equal(s.live.hostMode, 'auto');
  assert.equal(s.live.allowWebInternet, false);
  assert.deepEqual(s.displays, {});
  assert.equal(s.windows.accentMode, 'off');
  assert.deepEqual(s.ai.history, []);
  store.update('displays', { 1: { itemId: 'a', live: true }, 2: { itemId: 'b', live: false } });
  store.set('displays', { 2: { itemId: 'b', live: false } });
  assert.deepEqual(Object.keys(store.get().displays), ['2']);
  store.saveNow();
});

test('library: WebP and AVIF are recognised; .ani cursors get frame previews', () => {
  assert.ok(CONVERT_EXT.includes('.webp') && CONVERT_EXT.includes('.avif'));
  assert.equal(kindForFile('photo.avif'), 'image');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dw-'));
  const lib = new Library(dir, null);
  const px = (v) => new Uint8Array(32 * 32 * 4).fill(v);
  const ani = buildAni([1, 2, 3].map((v) => ({ images: [{ width: 32, height: 32, rgba: px(v * 60), hotspotX: 0, hotspotY: 0 }], delayMs: 100 })));
  const item = lib.addBuffer(ani, { kind: 'cursor', ext: '.ani', name: 'Spinner', role: 'Wait' });
  assert.equal(item.animated, true);
  assert.equal(item.frameUrls.length, 3);
  assert.deepEqual(item.frameDelays, [100, 100, 100]);
  assert.ok(item.previewUrl.endsWith('0.cur'));
  const cur = lib.addBuffer(buildCur([{ width: 32, height: 32, rgba: px(255), hotspotX: 0, hotspotY: 0 }]), { kind: 'cursor', ext: '.cur', name: 'Plain' });
  assert.equal(cur.animated, undefined);
  // .jfif pictures are stored as .jpg so Windows is happy with them.
  const src = path.join(dir, 'holiday.jfif');
  fs.writeFileSync(src, 'jpeg bytes');
  const res = lib.importPaths([src]);
  assert.ok(res.added[0].file.endsWith('.jpg'));
  // Removing an .ani also removes its extracted frames.
  assert.ok(fs.existsSync(`${item.file}.frames`));
  lib.remove(item.id);
  assert.equal(fs.existsSync(`${item.file}.frames`), false);
});
