/*
 * Driftwall - Windows personalization app
 * Copyright (c) 2026 William (William20100221). Licensed under the MIT License.
 *
 * cursor-tools.js - turns any picture (an AI result, a PNG you drew...) into
 * cursor-ready pixels:
 *   1. remove a flat background (flood fill from the edges),
 *   2. trim empty space and make it square,
 *   3. find a good click point (hotspot),
 *   4. resize to every size Windows uses (32 to 128 px).
 * The main process then packs the result into a real .cur file.
 */
(function () {
  'use strict';
  const DW = (window.DW = window.DW || {});

  const SIZES = [32, 48, 64, 96, 128];

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('That picture could not be opened.'));
      img.src = src;
    });
  }

  /** Draws an image onto a new canvas, limited to `max` pixels on its longest side. */
  function toCanvas(img, max = 512) {
    const scale = Math.min(1, max / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round((img.naturalWidth || img.width) * scale));
    c.height = Math.max(1, Math.round((img.naturalHeight || img.height) * scale));
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return c;
  }

  /**
   * Makes the background transparent by flood-filling from the image border
   * with every pixel that is close to the border colour.
   * Skipped automatically if the picture already has a transparent background.
   */
  function removeBackground(canvas, tolerance = 40) {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const { width: w, height: hgt } = canvas;
    const img = ctx.getImageData(0, 0, w, hgt);
    const d = img.data;
    const corners = [0, w - 1, (hgt - 1) * w, hgt * w - 1];
    if (corners.some((p) => d[p * 4 + 3] < 16)) return canvas; // already transparent

    // Average corner colour = the background colour.
    const bg = [0, 0, 0];
    for (const p of corners) for (let k = 0; k < 3; k++) bg[k] += d[p * 4 + k] / 4;
    const tol2 = tolerance * tolerance * 3;
    const near = (p) => {
      const i = p * 4;
      const dr = d[i] - bg[0]; const dg = d[i + 1] - bg[1]; const db = d[i + 2] - bg[2];
      return dr * dr + dg * dg + db * db <= tol2;
    };
    const seen = new Uint8Array(w * hgt);
    const stack = [];
    for (let x = 0; x < w; x++) { stack.push(x, (hgt - 1) * w + x); }
    for (let y = 0; y < hgt; y++) { stack.push(y * w, y * w + w - 1); }
    while (stack.length) {
      const p = stack.pop();
      if (seen[p] || !near(p)) continue;
      seen[p] = 1;
      d[p * 4 + 3] = 0;
      const x = p % w;
      if (x > 0) stack.push(p - 1);
      if (x < w - 1) stack.push(p + 1);
      if (p >= w) stack.push(p - w);
      if (p < w * (hgt - 1)) stack.push(p + w);
    }
    // Soften the cut edge: pixels next to removed ones get partial alpha.
    for (let p = 0; p < w * hgt; p++) {
      if (seen[p]) continue;
      const x = p % w;
      const n = (x > 0 && seen[p - 1]) + (x < w - 1 && seen[p + 1]) + (p >= w && seen[p - w]) + (p < w * (hgt - 1) && seen[p + w]);
      if (n) d[p * 4 + 3] = Math.round(d[p * 4 + 3] * (1 - n * 0.18));
    }
    ctx.putImageData(img, 0, 0);
    return canvas;
  }

  /** Crops to the visible pixels and pads to a square, with a small margin. */
  function trimToSquare(canvas, margin = 0.04) {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const { width: w, height: hgt } = canvas;
    const d = ctx.getImageData(0, 0, w, hgt).data;
    let minX = w; let minY = hgt; let maxX = -1; let maxY = -1;
    for (let y = 0; y < hgt; y++) {
      for (let x = 0; x < w; x++) {
        if (d[(y * w + x) * 4 + 3] > 10) {
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < 0) return canvas; // fully transparent: leave as is
    const cw = maxX - minX + 1;
    const ch = maxY - minY + 1;
    const side = Math.ceil(Math.max(cw, ch) * (1 + margin * 2));
    const out = document.createElement('canvas');
    out.width = side;
    out.height = side;
    // Pointer-style cursors are anchored top-left so the tip sits in the corner.
    const ox = Math.round(side * margin);
    const oy = Math.round(side * margin);
    out.getContext('2d').drawImage(canvas, minX, minY, cw, ch, ox, oy, cw, ch);
    return out;
  }

  /** Finds the visible pixel closest to the top-left corner (an arrow's tip). */
  function findTopLeftTip(canvas) {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const { width: w, height: hgt } = canvas;
    const d = ctx.getImageData(0, 0, w, hgt).data;
    let best = null;
    for (let y = 0; y < hgt; y++) {
      for (let x = 0; x < w; x++) {
        if (d[(y * w + x) * 4 + 3] > 120) {
          const score = x + y;
          if (!best || score < best.s) best = { s: score, x, y };
        }
      }
    }
    return best ? { x: best.x / (w - 1), y: best.y / (hgt - 1) } : { x: 0, y: 0 };
  }

  /** Default click point for a role. */
  function defaultHotspot(canvas, roleHotspot) {
    switch (roleHotspot) {
      case 'center': return { x: 0.5, y: 0.5 };
      case 'top-center': return { x: 0.5, y: 0 };
      case 'bottom-center': return { x: 0.5, y: 1 };
      case 'bottom-left': return { x: 0, y: 1 };
      default: return findTopLeftTip(canvas);
    }
  }

  /** Resizes in halving steps for a sharp, clean small cursor. */
  function resizeTo(canvas, size) {
    let src = canvas;
    while (src.width / 2 >= size * 1.1) {
      const half = document.createElement('canvas');
      half.width = Math.max(size, Math.round(src.width / 2));
      half.height = Math.max(size, Math.round(src.height / 2));
      const hc = half.getContext('2d');
      hc.imageSmoothingQuality = 'high';
      hc.drawImage(src, 0, 0, half.width, half.height);
      src = half;
    }
    const out = document.createElement('canvas');
    out.width = size;
    out.height = size;
    const ctx = out.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, 0, 0, size, size);
    return out;
  }

  /** Returns [{ width, height, rgba }] for every cursor size. */
  function toCursorImages(canvas) {
    return SIZES.map((size) => {
      const c = resizeTo(canvas, size);
      const data = c.getContext('2d').getImageData(0, 0, size, size).data;
      return { width: size, height: size, rgba: new Uint8Array(data.buffer.slice(0)) };
    });
  }

  /**
   * Full pipeline used by the cursor maker.
   * @returns {Promise<HTMLCanvasElement>} the prepared square image
   */
  async function prepare(src, { removeBg = true, tolerance = 40 } = {}) {
    const img = await loadImage(src);
    let c = toCanvas(img, 512);
    if (removeBg) c = removeBackground(c, tolerance);
    return trimToSquare(c);
  }

  DW.cursorTools = { SIZES, loadImage, prepare, removeBackground, trimToSquare, defaultHotspot, findTopLeftTip, resizeTo, toCursorImages };
})();
