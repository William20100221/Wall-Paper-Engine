/* Driftwall - Copyright (c) 2026 William (William20100221). MIT License. */
'use strict';
// Tests for the bugs fixed in v0.2.1.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Automation } = require('../src/main/automation');
const { SettingsStore, DEFAULTS, mergeDefaults } = require('../src/main/settings');
const { Library } = require('../src/main/library');
const { buildPrompt } = require('../src/main/ai/prompts');
const { generateImage, sniffImageType } = require('../src/main/ai/providers');
const { buildCur } = require('../src/main/curfile');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'driftwall-fix-'));

function automationWith(settings) {
  const applied = [];
  const a = new Automation({
    getSettings: () => settings.get(),
    updateSettings: (section, patch) => settings.update(section, patch),
    getItem: (id) => ({ id }),
    applyItem: async (item) => applied.push(item.id),
    setTheme: async () => {},
  });
  return { a, applied };
}

test('slideshow: "Next" works while the slideshow is off and never turns it on', async () => {
  const settings = new SettingsStore(tmp());
  settings.update('slideshow', { enabled: false, itemIds: ['a', 'b', 'c'], shuffle: false, lastIndex: 0 });
  const { a, applied } = automationWith(settings);
  await a.nextSlide();
  assert.deepEqual(applied, ['b']);
  assert.equal(settings.get().slideshow.enabled, false);
  assert.equal(settings.get().slideshow.lastIndex, 1);
});

test('automation: changing the slideshow does not re-apply the day / night wallpaper', async () => {
  const settings = new SettingsStore(tmp());
  settings.update('schedule', { enabled: true, dayItemId: 'day', nightItemId: 'night', switchTheme: false, dayStart: '00:00', nightStart: '23:59' });
  const { a, applied } = automationWith(settings);
  await a.tick();
  assert.deepEqual(applied, ['day']);
  // e.g. "Include in slideshow" in a wallpaper's details
  a.reset('slideshow', { itemIds: ['x'] });
  await a.tick();
  assert.deepEqual(applied, ['day']);
  // Changing the schedule itself applies it again.
  a.reset('schedule', { dayItemId: 'day' });
  await a.tick();
  assert.deepEqual(applied, ['day', 'day']);
});

test('automation: adding a picture keeps the slideshow timer, changing the interval restarts it', () => {
  const settings = new SettingsStore(tmp());
  const { a } = automationWith(settings);
  a.tick = async () => {};
  a.lastSlideAt = 1000;
  a.reset('slideshow', { itemIds: ['x'] });
  assert.equal(a.lastSlideAt, 1000);
  a.reset('slideshow', { intervalMinutes: 5 });
  assert.ok(a.lastSlideAt > 1000);
});

test('settings: a damaged settings.json is kept as .broken instead of being lost', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'settings.json'), '{"cursors": {"backup": {"Arrow": "C:\\\\x.cur"');
  const s = new SettingsStore(dir);
  assert.deepEqual(s.get().live, mergeDefaults(DEFAULTS, {}).live);
  assert.ok(fs.existsSync(path.join(dir, 'settings.json.broken')));
});

test('settings: a failed background save does not crash the app', async () => {
  const dir = tmp();
  const s = new SettingsStore(dir);
  s.saveNow = () => { throw new Error('disk full'); };
  s.update('live', { muted: false });
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(s.saveError.message, 'disk full');
});

test('library: one damaged file does not stop a cursor pack, and the problem is reported', () => {
  const lib = new Library(tmp(), null);
  const pack = tmp();
  const pixel = { width: 1, height: 1, rgba: Buffer.from([0, 0, 0, 255]), hotspotX: 0, hotspotY: 0 };
  fs.writeFileSync(path.join(pack, 'Normal.cur'), buildCur([pixel]));
  fs.writeFileSync(path.join(pack, 'Link.cur'), 'damaged');
  const res = lib.importPaths([pack]);
  assert.equal(res.sets.length, 1);
  assert.deepEqual(Object.keys(res.sets[0].roles), ['Arrow']);
  assert.equal(res.errors.length, 1);
  assert.match(res.errors[0], /Link\.cur/);
  // No half-imported leftovers: only the good cursor is in the library.
  assert.equal(lib.list().items.filter((i) => i.kind === 'cursor').length, 1);
});

test('library: dropping a folder of pictures adds the pictures', () => {
  const lib = new Library(tmp(), null);
  const folder = tmp();
  fs.writeFileSync(path.join(folder, 'beach.jpg'), 'jpg');
  fs.writeFileSync(path.join(folder, 'clip.mp4'), 'mp4');
  fs.writeFileSync(path.join(folder, 'notes.txt'), 'txt');
  const res = lib.importPaths([folder]);
  assert.equal(res.sets.length, 0);
  assert.deepEqual(res.added.map((i) => i.kind).sort(), ['image', 'video']);
  // The cursor page's "Import pack folder" still only looks for cursors.
  assert.match(lib.importPaths([folder], { cursorFolders: true }).errors[0], /No \.cur or \.ani/);
});

test('prompts: "$" in what the user typed is kept as typed', () => {
  const p = buildPrompt({ kind: 'wallpaper', templateId: 'minimal-gradient', subject: 'a $& sign and $1' });
  assert.match(p, /a \$& sign and \$1/);
});

test('ai: the real picture type is used, whatever the service says', async () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(sniffImageType(jpeg), 'image/jpeg');
  assert.equal(sniffImageType(Buffer.from('RIFF....WEBPVP8 ', 'ascii')), 'image/webp');
  assert.equal(sniffImageType(Buffer.from('??'), 'image/png'), 'image/png');
  const fetchImpl = async () => ({ ok: true, status: 200, json: async () => ({ data: [{ b64_json: jpeg.toString('base64') }] }) });
  const r = await generateImage({ provider: 'compatible', baseUrl: 'https://x.test/v1', apiKey: 'k', model: 'm', prompt: 'p', kind: 'wallpaper', fetchImpl });
  assert.equal(r.mimeType, 'image/jpeg');
});

test('ai: dall-e-3 with a reference picture explains itself without calling the service', async () => {
  let called = false;
  const fetchImpl = async () => { called = true; return { ok: true, json: async () => ({}) }; };
  await assert.rejects(
    generateImage({ provider: 'openai', apiKey: 'k', model: 'dall-e-3', prompt: 'p', kind: 'wallpaper', reference: { data: Buffer.from('x'), mimeType: 'image/png' }, fetchImpl }),
    /can't use a reference picture/,
  );
  assert.equal(called, false);
});
