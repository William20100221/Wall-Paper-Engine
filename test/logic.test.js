// Driftwall - Copyright (c) 2026 William (William20100221). MIT License.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SettingsStore, mergeDefaults, DEFAULTS } = require('../src/main/settings');
const { isNight, parseTime, nextSlideIndex, Automation } = require('../src/main/automation');
const { SecretStore } = require('../src/main/secrets');
const { Library, kindForFile, prettyName } = require('../src/main/library');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'driftwall-test-'));

test('settings: defaults are merged into old files and saved atomically', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ live: { muted: false }, extra: 1 }));
  const s = new SettingsStore(dir);
  assert.equal(s.get().live.muted, false);
  assert.equal(s.get().live.fps, DEFAULTS.live.fps);
  assert.equal(s.get().extra, 1);
  s.update('slideshow', { enabled: true });
  s.saveNow();
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8')).slideshow.enabled, true);
  assert.throws(() => s.update('nope', {}));
  assert.deepEqual(mergeDefaults({ a: [1] }, { a: 'bad' }), { a: [1] });
});

test('automation: day / night detection', () => {
  const at = (h, m = 0) => new Date(2026, 0, 1, h, m);
  assert.equal(parseTime('7:30'), 450);
  assert.equal(parseTime('25:00'), null);
  assert.equal(isNight(at(6, 59), '07:00', '19:00'), true);
  assert.equal(isNight(at(7, 0), '07:00', '19:00'), false);
  assert.equal(isNight(at(19, 0), '07:00', '19:00'), true);
  assert.equal(isNight(at(23), '22:00', '06:00'), false); // inverted: "day" starts at 22:00
  assert.equal(isNight(at(12), '22:00', '06:00'), true);
  assert.equal(isNight(at(12), 'bad', '19:00'), false);
});

test('automation: slideshow order never repeats the same picture', () => {
  assert.equal(nextSlideIndex(0, -1, true), -1);
  assert.equal(nextSlideIndex(1, 0, true), 0);
  assert.equal(nextSlideIndex(3, 2, false), 0);
  for (let i = 0; i < 200; i++) {
    const last = i % 5;
    const next = nextSlideIndex(5, last, true);
    assert.notEqual(next, last);
    assert.ok(next >= 0 && next < 5);
  }
});

test('automation: schedule applies the right wallpaper and theme once per period', async () => {
  const settings = mergeDefaults(DEFAULTS, { schedule: { enabled: true, dayItemId: 'd', nightItemId: 'n', switchTheme: true } });
  const applied = [];
  const themes = [];
  const a = new Automation({
    getSettings: () => settings,
    updateSettings: () => {},
    getItem: (id) => ({ id }),
    applyItem: async (item) => applied.push(item.id),
    setTheme: async (m) => themes.push(m),
  });
  await a.tick(new Date(2026, 0, 1, 12));
  await a.tick(new Date(2026, 0, 1, 13));
  await a.tick(new Date(2026, 0, 1, 21));
  assert.deepEqual(applied, ['d', 'n']);
  assert.deepEqual(themes, ['light', 'dark']);
});

test('automation: "next wallpaper" works with the slideshow off and never switches it on', async () => {
  const settings = { schedule: { enabled: false }, slideshow: { enabled: false, itemIds: ['a', 'b'], intervalMinutes: 30, shuffle: false, lastIndex: 0 } };
  const seenEnabled = [];
  const a = new Automation({
    getSettings: () => settings,
    updateSettings: (section, patch) => { settings[section] = { ...settings[section], ...patch }; },
    getItem: (id) => ({ id }),
    applyItem: async (item) => seenEnabled.push([item.id, settings.slideshow.enabled]),
    setTheme: async () => {},
  });
  await a.nextSlide();
  assert.deepEqual(seenEnabled, [['b', false]]);
  assert.equal(settings.slideshow.enabled, false);
  assert.equal(settings.slideshow.lastIndex, 1);
});

test('secrets: keys are encrypted at rest and only a hint is exposed', () => {
  const dir = tmp();
  const fake = {
    isEncryptionAvailable: () => true,
    encryptString: (s) => Buffer.from(s.split('').reverse().join('')),
    decryptString: (b) => b.toString().split('').reverse().join(''),
  };
  const s = new SecretStore(dir, fake);
  s.set('openai', 'sk-test-1234567890');
  const raw = fs.readFileSync(path.join(dir, 'secrets.json'), 'utf8');
  assert.ok(!raw.includes('sk-test-1234567890'));
  assert.equal(new SecretStore(dir, fake).get('openai'), 'sk-test-1234567890');
  assert.deepEqual(s.status().openai, { saved: true, hint: '••••7890', persistent: true });
  s.set('openai', '');
  assert.equal(s.get('openai'), '');
  const noEnc = new SecretStore(tmp(), { isEncryptionAvailable: () => false });
  noEnc.set('gemini', 'abcd1234');
  assert.equal(noEnc.get('gemini'), 'abcd1234');
  assert.equal(noEnc.status().gemini.persistent, false);
});

test('library: file kinds and names', () => {
  assert.equal(kindForFile('a.JPG'), 'image');
  assert.equal(kindForFile('a.gif'), 'gif');
  assert.equal(kindForFile('a.mp4'), 'video');
  assert.equal(kindForFile('a.html'), 'web');
  assert.equal(kindForFile('a.ani'), 'cursor');
  assert.equal(kindForFile('a.exe'), null);
  assert.equal(prettyName('C:/x/my_cool-wallpaper.jpg'), 'My cool wallpaper');
});

test('library: installs built-ins, imports, cursor packs and removal', () => {
  const dir = tmp();
  const lib = new Library(dir, path.join(__dirname, '..', 'assets'));
  const { items, cursorSets } = lib.list();
  assert.equal(items.filter((i) => i.kind === 'image').length, 6);
  assert.equal(items.filter((i) => i.kind === 'scene').length, 4);
  assert.equal(cursorSets.length, 2);
  assert.equal(cursorSets[0].name, 'Driftwall Midnight');
  assert.equal(Object.keys(cursorSets[0].roles).length, 14);
  const resolved = lib.resolveCursorSet(cursorSets[0].id);
  assert.ok(fs.existsSync(resolved.files.Arrow));
  assert.ok(items[0].url.startsWith('file://'));

  // Importing again from a fresh object does not duplicate built-ins.
  const again = new Library(dir, path.join(__dirname, '..', 'assets'));
  assert.equal(again.list().items.length, items.length);

  const src = path.join(tmp(), 'clip.mp4');
  fs.writeFileSync(src, 'fake video');
  const bad = path.join(path.dirname(src), 'fake.cur');
  fs.writeFileSync(bad, 'not a cursor');
  const res = again.importPaths([src, bad, path.join(path.dirname(src), 'missing.png')]);
  assert.equal(res.added.length, 1);
  assert.equal(res.added[0].kind, 'video');
  assert.equal(res.errors.length, 2);

  const id = res.added[0].id;
  assert.ok(again.remove(id));
  assert.equal(again.get(id), null);
  assert.ok(again.get('scene:aurora'));
});
