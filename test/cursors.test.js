// Driftwall - Copyright (c) 2026 William (William20100221). MIT License.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { guessRole, parseInstallInf, ROLE_IDS } = require('../src/main/cursors');
const { encodeValue, decodeValue, subKeyOf, TYPES } = require('../src/main/native/registry');

test('guesses pointer roles from common file names', () => {
  const cases = {
    'Normal Select.cur': 'Arrow', 'arrow.cur': 'Arrow', 'Link Select.ani': 'Hand', 'hand.cur': 'Hand',
    'Text Select.cur': 'IBeam', 'busy.ani': 'Wait', 'Working In Background.ani': 'AppStarting',
    'Precision.cur': 'Crosshair', 'Unavailable.cur': 'No', 'Vertical Resize.cur': 'SizeNS', 'horz.cur': 'SizeWE',
    'dgn1.cur': 'SizeNWSE', 'Diagonal2.cur': 'SizeNESW', 'move.cur': 'SizeAll', 'uparrow.cur': 'UpArrow',
    'Alternate Select.cur': 'UpArrow', 'Help Select.cur': 'Help', 'Handwriting.cur': 'NWPen', 'Location Select.cur': 'Pin',
    'Person Select.cur': 'Person', 'random.cur': null,
  };
  for (const [file, role] of Object.entries(cases)) assert.equal(guessRole(file), role, file);
});

test('parses a standard install.inf', () => {
  const inf = `[Version]
signature="$CHICAGO$"
[Scheme.Reg]
HKCU,"Control Panel\\Cursors\\Schemes","%SCHEME_NAME%",,"%10%\\%CUR_DIR%\\%pointer%,%10%\\%CUR_DIR%\\%help%,%10%\\%CUR_DIR%\\%work%,%10%\\%CUR_DIR%\\%busy%,,%10%\\%CUR_DIR%\\%text%"
[Strings]
CUR_DIR = "Cursors\\Cool Pack"
SCHEME_NAME = "Cool Pack"
pointer = "Normal.ani"
help = "Help.cur"
work = "Working.ani"
busy = "Busy.ani"
text = "Text.cur"
`;
  const parsed = parseInstallInf(inf);
  assert.equal(parsed.name, 'Cool Pack');
  assert.deepEqual(parsed.files, { Arrow: 'Normal.ani', Help: 'Help.cur', AppStarting: 'Working.ani', Wait: 'Busy.ani', IBeam: 'Text.cur' });
});

test('the built-in cursor packs map every file to a role', () => {
  for (const pack of ['driftwall-midnight', 'driftwall-snow']) {
    const dir = path.join(__dirname, '..', 'assets', 'cursors', pack);
    const parsed = parseInstallInf(fs.readFileSync(path.join(dir, 'install.inf'), 'latin1'));
    assert.ok(parsed.name.startsWith('Driftwall'));
    assert.equal(Object.keys(parsed.files).length, 14);
    for (const [role, file] of Object.entries(parsed.files)) {
      assert.ok(ROLE_IDS.includes(role));
      assert.ok(fs.existsSync(path.join(dir, file)), file);
      assert.equal(guessRole(file), role, `${file} name should match its role too`);
    }
  }
});

test('registry values round-trip, including non-English paths', () => {
  const path1 = 'C:\\Users\\李雷\\AppData\\Roaming\\Driftwall\\library\\cursors\\é.cur';
  const sz = encodeValue('REG_EXPAND_SZ', path1);
  assert.equal(sz.length, (path1.length + 1) * 2, 'UTF-16 with a closing zero');
  assert.deepEqual(decodeValue(TYPES.REG_EXPAND_SZ, sz), { type: 'REG_EXPAND_SZ', data: path1 });
  assert.deepEqual(decodeValue(TYPES.REG_DWORD, encodeValue('REG_DWORD', 48)), { type: 'REG_DWORD', data: 48 });
  assert.equal(encodeValue('REG_DWORD', 0xffffffff).readUInt32LE(0), 0xffffffff);
  const bin = decodeValue(TYPES.REG_BINARY, encodeValue('REG_BINARY', Buffer.from([1, 2, 3])));
  assert.deepEqual([...bin.data], [1, 2, 3]);
  assert.equal(subKeyOf('HKCU\\Control Panel\\Cursors'), 'Control Panel\\Cursors');
  assert.throws(() => subKeyOf('HKLM\\SOFTWARE\\Microsoft'), /HKEY_CURRENT_USER/);
});

test('the link hand clicks at its finger tip; centred pointers click in the middle', () => {
  const { ROLES } = require('../src/main/cursors');
  const by = Object.fromEntries(ROLES.map((r) => [r.id, r.hotspot]));
  assert.equal(by.Hand, 'top-tip');
  assert.equal(by.IBeam, 'center');
  assert.equal(by.Arrow, 'top-left');
});

test('restoring the backup puts the pointer size back to normal when the user never changed it', async () => {
  // cursors.js with stand-ins for Windows: records every registry write.
  const writes = [];
  const win32 = require('../src/main/native/win32');
  const registry = require('../src/main/native/registry');
  const saved = { available: win32.available, SystemParametersInfoPtrW: win32.SystemParametersInfoPtrW, setValue: registry.setValue, setDefault: registry.setDefault };
  win32.available = true;
  win32.SystemParametersInfoPtrW = () => 1;
  registry.setValue = async (_key, name, type, data) => { writes.push([name, type, data]); };
  registry.setDefault = async (key, type, data) => registry.setValue(key, '', type, data);
  try {
    const { restoreScheme } = require('../src/main/cursors');
    await restoreScheme({ '': 'Windows Default', Arrow: '%SystemRoot%\\cursors\\aero_arrow.cur' });
    assert.deepStrictEqual(writes.find(([name]) => name === 'CursorBaseSize'), ['CursorBaseSize', 'REG_DWORD', 32]);
    writes.length = 0;
    await restoreScheme({ CursorBaseSize: 64 });
    assert.deepStrictEqual(writes.find(([name]) => name === 'CursorBaseSize'), ['CursorBaseSize', 'REG_DWORD', 64]);
  } finally {
    Object.assign(win32, { available: saved.available, SystemParametersInfoPtrW: saved.SystemParametersInfoPtrW });
    Object.assign(registry, { setValue: saved.setValue, setDefault: saved.setDefault });
  }
});
