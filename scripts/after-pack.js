/*
 * Driftwall - Windows personalization app
 * Copyright (c) 2026 William (William20100221). Licensed under the MIT License.
 *
 * after-pack.js - electron-builder hook. Sets the Driftwall icon, version and
 * copyright on Driftwall.exe using "resedit" (pure JavaScript), so the
 * Windows build can also be made on macOS/Linux without Wine.
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return;
  const ResEdit = await import('resedit');
  const { NtExecutable, NtExecutableResource, Data, Resource } = ResEdit.default || ResEdit;
  const pkg = context.packager.appInfo;
  const exePath = path.join(context.appOutDir, `${pkg.productFilename}.exe`);
  const exe = NtExecutable.from(fs.readFileSync(exePath), { ignoreCert: true });
  const res = NtExecutableResource.from(exe);

  const iconFile = Data.IconFile.from(fs.readFileSync(path.join(__dirname, '..', 'assets', 'icon.ico')));
  Resource.IconGroupEntry.replaceIconsForResource(res.entries, 1, 1033, iconFile.icons.map((i) => i.data));

  const [vi] = Resource.VersionInfo.fromEntries(res.entries);
  const [major, minor, patch] = pkg.version.split('.').map(Number);
  vi.setFileVersion(major, minor, patch, 0, 1033);
  vi.setProductVersion(major, minor, patch, 0, 1033);
  vi.setStringValues({ lang: 1033, codepage: 1200 }, {
    FileDescription: 'Driftwall',
    ProductName: 'Driftwall',
    CompanyName: 'William (William20100221)',
    LegalCopyright: 'Copyright (c) 2026 William (William20100221). MIT License.',
    OriginalFilename: `${pkg.productFilename}.exe`,
    InternalName: 'Driftwall',
  });
  vi.outputToResourceEntries(res.entries);
  res.outputResource(exe);
  fs.writeFileSync(exePath, Buffer.from(exe.generate()));
  console.log('  • set Driftwall icon and version info on', path.basename(exePath));
};
