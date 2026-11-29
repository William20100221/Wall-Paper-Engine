/*
 * Driftwall - Windows personalization app
 * Copyright (c) 2026 William (William20100221). Licensed under the MIT License.
 *
 * curfile.js - builds Windows .cur cursor files from raw RGBA pixels.
 *
 * A .cur file is the same container as an .ico file, except the header says
 * "cursor" (type 2) and each image entry stores the hotspot (the exact pixel
 * that clicks). We store several sizes in one file so the cursor stays sharp
 * at every Windows cursor size setting. Each image is a classic 32-bit BMP
 * (with alpha) followed by a 1-bit transparency mask, which every version of
 * Windows understands.
 */
'use strict';

/**
 * @typedef {object} CursorImage
 * @property {number} width   pixels (1-256)
 * @property {number} height  pixels (1-256)
 * @property {Uint8Array|Buffer} rgba  width*height*4 bytes, top row first
 * @property {number} hotspotX  click point, 0..width-1
 * @property {number} hotspotY  click point, 0..height-1
 */

/** Encodes one image as BITMAPINFOHEADER + BGRA pixels + AND mask. */
function encodeBitmap({ width, height, rgba }) {
  const xorSize = width * height * 4;
  const maskStride = Math.ceil(width / 32) * 4; // each mask row is padded to 4 bytes
  const maskSize = maskStride * height;
  const buf = Buffer.alloc(40 + xorSize + maskSize);

  // BITMAPINFOHEADER. Height is doubled because the mask follows the pixels.
  buf.writeUInt32LE(40, 0);
  buf.writeInt32LE(width, 4);
  buf.writeInt32LE(height * 2, 8);
  buf.writeUInt16LE(1, 12); // planes
  buf.writeUInt16LE(32, 14); // bits per pixel
  buf.writeUInt32LE(0, 16); // BI_RGB (no compression)
  buf.writeUInt32LE(xorSize + maskSize, 20);

  // Pixels are stored bottom row first, as BGRA.
  let o = 40;
  for (let y = height - 1; y >= 0; y--) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      buf[o++] = rgba[i + 2];
      buf[o++] = rgba[i + 1];
      buf[o++] = rgba[i];
      buf[o++] = rgba[i + 3];
    }
  }
  // AND mask: bit = 1 means "transparent". Also bottom row first.
  for (let y = height - 1, row = 0; y >= 0; y--, row++) {
    const rowStart = 40 + xorSize + row * maskStride;
    for (let x = 0; x < width; x++) {
      if (rgba[(y * width + x) * 4 + 3] === 0) buf[rowStart + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  return buf;
}

/**
 * Builds a complete .cur file.
 * @param {CursorImage[]} images one or more sizes of the same cursor
 * @returns {Buffer}
 */
function buildCur(images) {
  if (!images.length) throw new Error('A cursor needs at least one image.');
  const bitmaps = images.map((img) => {
    if (img.width < 1 || img.width > 256 || img.height < 1 || img.height > 256) {
      throw new Error('Cursor images must be between 1 and 256 pixels.');
    }
    if (img.rgba.length !== img.width * img.height * 4) throw new Error('Pixel data does not match the size.');
    return encodeBitmap(img);
  });
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(2, 2); // 2 = cursor
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach((img, i) => {
    const e = 6 + i * 16;
    header[e] = img.width === 256 ? 0 : img.width; // 0 means 256
    header[e + 1] = img.height === 256 ? 0 : img.height;
    header[e + 2] = 0; // palette size (none)
    header[e + 3] = 0; // reserved
    header.writeUInt16LE(clamp(Math.round(img.hotspotX), 0, img.width - 1), e + 4);
    header.writeUInt16LE(clamp(Math.round(img.hotspotY), 0, img.height - 1), e + 6);
    header.writeUInt32LE(bitmaps[i].length, e + 8);
    header.writeUInt32LE(offset, e + 12);
    offset += bitmaps[i].length;
  });
  return Buffer.concat([header, ...bitmaps]);
}

/** Reads the directory of a .cur/.ico file (used by tests and import checks). */
function readCurHeader(buf) {
  if (buf.length < 6 || buf.readUInt16LE(0) !== 0) throw new Error('Not a cursor file.');
  const type = buf.readUInt16LE(2);
  const count = buf.readUInt16LE(4);
  const entries = [];
  for (let i = 0; i < count; i++) {
    const e = 6 + i * 16;
    entries.push({
      width: buf[e] || 256,
      height: buf[e + 1] || 256,
      hotspotX: buf.readUInt16LE(e + 4),
      hotspotY: buf.readUInt16LE(e + 6),
      size: buf.readUInt32LE(e + 8),
      offset: buf.readUInt32LE(e + 12),
    });
  }
  return { type, count, entries };
}

/** Quick check that a file looks like a real .cur or .ani cursor. */
function looksLikeCursor(buf) {
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'ACON') return 'ani';
  if (buf.length >= 6 && buf.readUInt16LE(0) === 0 && buf.readUInt16LE(2) === 2) return 'cur';
  return null;
}

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

module.exports = { buildCur, readCurHeader, looksLikeCursor };
