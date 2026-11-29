// Driftwall - Copyright (c) 2026 William (William20100221). MIT License.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { guessRole, parseInstallInf, ROLE_IDS } = require('../src/main/cursors');
const { parseQueryOutput } = require('../src/main/native/registry');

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

test('parses reg.exe query output', () => {
  const out = '\r\nHKEY_CURRENT_USER\\Control Panel\\Cursors\r\n    (Default)    REG_SZ    Windows Default\r\n    Arrow    REG_EXPAND_SZ    %SystemRoot%\\cursors\\aero_arrow.cur\r\n    IBeam    REG_EXPAND_SZ    \r\n    CursorBaseSize    REG_DWORD    0x20\r\n';
  const v = parseQueryOutput(out);
  assert.equal(v[''].data, 'Windows Default');
  assert.equal(v.Arrow.data, '%SystemRoot%\\cursors\\aero_arrow.cur');
  assert.equal(v.IBeam.data, '');
  assert.equal(v.CursorBaseSize.data, 32);
});
