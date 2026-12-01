// Driftwall - Copyright (c) 2026 William (William20100221). MIT License.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { buildCur, readCurHeader, looksLikeCursor, buildAni, parseAni } = require('../src/main/curfile');

function solid(size, alphaFn) {
  const rgba = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = (y * size + x) * 4;
    rgba.set([255, 0, 0, alphaFn(x, y)], i);
  }
  return rgba;
}

test('builds a multi-size .cur with hotspots', () => {
  const buf = buildCur([
    { width: 32, height: 32, rgba: solid(32, () => 255), hotspotX: 0, hotspotY: 0 },
    { width: 256, height: 256, rgba: solid(256, () => 255), hotspotX: 128, hotspotY: 255 },
  ]);
  const head = readCurHeader(buf);
  assert.equal(head.type, 2);
  assert.equal(head.count, 2);
  assert.deepEqual([head.entries[0].width, head.entries[0].hotspotX, head.entries[0].hotspotY], [32, 0, 0]);
  assert.deepEqual([head.entries[1].width, head.entries[1].hotspotX, head.entries[1].hotspotY], [256, 128, 255]);
  // First image data starts right after the directory and has a BITMAPINFOHEADER
  assert.equal(head.entries[0].offset, 6 + 32);
  assert.equal(buf.readUInt32LE(head.entries[0].offset), 40);
  assert.equal(buf.readInt32LE(head.entries[0].offset + 8), 64); // doubled height
  assert.equal(head.entries[1].offset, head.entries[0].offset + head.entries[0].size);
  assert.equal(looksLikeCursor(buf), 'cur');
});

test('stores pixels bottom-up as BGRA and builds the transparency mask', () => {
  // top-left pixel transparent, everything else opaque red
  const rgba = solid(32, (x, y) => (x === 0 && y === 0 ? 0 : 255));
  const buf = buildCur([{ width: 32, height: 32, rgba, hotspotX: 0, hotspotY: 0 }]);
  const off = readCurHeader(buf).entries[0].offset + 40;
  // last stored row (index 31) is the image's top row
  const topLeft = off + 31 * 32 * 4;
  assert.deepEqual([...buf.subarray(topLeft, topLeft + 4)], [0, 0, 255, 0]);
  assert.deepEqual([...buf.subarray(off, off + 4)], [0, 0, 255, 255]);
  const maskOff = off + 32 * 32 * 4;
  assert.equal(buf[maskOff + 31 * 4] & 0x80, 0x80); // top row is the last mask row
  assert.equal(buf[maskOff] & 0x80, 0);
});

test('rejects bad input', () => {
  assert.throws(() => buildCur([]));
  assert.throws(() => buildCur([{ width: 300, height: 300, rgba: new Uint8Array(300 * 300 * 4), hotspotX: 0, hotspotY: 0 }]));
  assert.throws(() => buildCur([{ width: 4, height: 4, rgba: new Uint8Array(3), hotspotX: 0, hotspotY: 0 }]));
});

test('recognises .ani files and rejects others', () => {
  const ani = Buffer.alloc(16);
  ani.write('RIFF', 0, 'ascii');
  ani.write('ACON', 8, 'ascii');
  assert.equal(looksLikeCursor(ani), 'ani');
  assert.equal(looksLikeCursor(Buffer.from('hello world!')), null);
});

test('builds an animated .ani that Windows and our parser understand', () => {
  const frame = (v) => ({ images: [{ width: 32, height: 32, rgba: solid(32, () => v), hotspotX: 16, hotspotY: 16 }], delayMs: 50 });
  const ani = buildAni([frame(255), frame(128), { ...frame(64), delayMs: 200 }]);
  assert.equal(looksLikeCursor(ani), 'ani');
  assert.equal(ani.readUInt32LE(4), ani.length - 8, 'RIFF size covers the whole file');
  const parsed = parseAni(ani);
  assert.equal(parsed.frames.length, 3);
  assert.equal(parsed.steps, 3);
  assert.deepEqual(parsed.rates, [3, 3, 12], '50 ms = 3 jiffies, 200 ms = 12 jiffies');
  for (const f of parsed.frames) {
    const head = readCurHeader(f);
    assert.equal(head.type, 2);
    assert.deepEqual([head.entries[0].hotspotX, head.entries[0].hotspotY], [16, 16]);
  }
  // anih: 36-byte header, frame count, AF_ICON flag
  const anihAt = ani.indexOf(Buffer.from('anih'));
  assert.equal(ani.readUInt32LE(anihAt + 4), 36);
  assert.equal(ani.readUInt32LE(anihAt + 8 + 4), 3);
  assert.equal(ani.readUInt32LE(anihAt + 8 + 32) & 1, 1);
  assert.throws(() => buildAni([]));
  assert.throws(() => parseAni(buildCur(frame(1).images)));
});

test('.ani files with a "seq" chunk play their frames in that order', () => {
  const chunk = (id, data) => {
    const head = Buffer.alloc(8);
    head.write(id, 0, 'ascii');
    head.writeUInt32LE(data.length, 4);
    return Buffer.concat([head, data, Buffer.alloc(data.length % 2)]);
  };
  const u32s = (list) => { const b = Buffer.alloc(4 * list.length); list.forEach((v, i) => b.writeUInt32LE(v, i * 4)); return b; };
  const frame = (v) => buildCur([{ width: 32, height: 32, rgba: solid(32, () => v), hotspotX: 0, hotspotY: 0 }]);
  const anih = Buffer.alloc(36);
  anih.writeUInt32LE(36, 0);
  anih.writeUInt32LE(2, 4); // 2 frames
  anih.writeUInt32LE(3, 8); // 3 steps
  anih.writeUInt32LE(6, 28);
  anih.writeUInt32LE(3, 32); // AF_ICON | AF_SEQUENCE
  const body = Buffer.concat([
    Buffer.from('ACON', 'ascii'),
    chunk('anih', anih),
    chunk('rate', u32s([6, 12, 3])),
    chunk('seq ', u32s([1, 0, 1])),
    chunk('LIST', Buffer.concat([Buffer.from('fram', 'ascii'), chunk('icon', frame(10)), chunk('icon', frame(200))])),
  ]);
  const head = Buffer.alloc(8);
  head.write('RIFF', 0, 'ascii');
  head.writeUInt32LE(body.length, 4);
  const parsed = parseAni(Buffer.concat([head, body]));
  assert.equal(parsed.frames.length, 2);
  assert.equal(parsed.steps, 3);
  assert.deepEqual(parsed.sequence, [1, 0, 1]);
  assert.deepEqual(parsed.rates, [6, 12, 3], 'one rate per step');
  // Without a seq chunk, every frame plays once, in order.
  assert.deepEqual(parseAni(buildAni([{ images: [{ width: 32, height: 32, rgba: solid(32, () => 1), hotspotX: 0, hotspotY: 0 }], delayMs: 100 }])).sequence, [0]);
});
