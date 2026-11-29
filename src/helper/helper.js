/*
 * Driftwall - Windows personalization app
 * Copyright (c) 2026 William (William20100221). Licensed under the MIT License.
 *
 * helper.js - functions the main process calls in the invisible helper page.
 */
(function () {
  'use strict';

  function loadImage(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('This picture could not be opened.'));
      img.src = url;
    });
  }

  function loadVideoFrame(url) {
    return new Promise((resolve, reject) => {
      const v = document.createElement('video');
      v.muted = true;
      v.preload = 'auto';
      v.onloadeddata = () => { v.currentTime = Math.min(1, (v.duration || 2) / 2); };
      v.onseeked = () => resolve(v);
      v.onerror = () => reject(new Error('This video could not be opened.'));
      v.src = url;
    });
  }

  /** Converts any picture Chromium can read into a JPEG data URL. */
  window.convertToJpeg = async function (url, quality = 0.95) {
    const img = await loadImage(url);
    const c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0);
    return c.toDataURL('image/jpeg', quality);
  };

  /**
   * Finds a pleasant accent colour in a picture or video: the most common
   * colour among reasonably saturated pixels (greys and near-black/white are
   * ignored, like Windows' own automatic accent).
   */
  window.dominantColor = async function (url, kind) {
    const src = kind === 'video' ? await loadVideoFrame(url) : await loadImage(url);
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 36;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(src, 0, 0, c.width, c.height);
    const d = ctx.getImageData(0, 0, c.width, c.height).data;
    const buckets = new Map();
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i]; const g = d[i + 1]; const b = d[i + 2];
      const max = Math.max(r, g, b); const min = Math.min(r, g, b);
      const sat = max ? (max - min) / max : 0;
      if (sat < 0.25 || max < 50 || max > 245) continue;
      const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      const e = buckets.get(key) || { n: 0, r: 0, g: 0, b: 0, w: 0 };
      const w = 1 + sat;
      e.n += w; e.r += r * w; e.g += g * w; e.b += b * w; e.w += w;
      buckets.set(key, e);
    }
    let best = null;
    for (const e of buckets.values()) if (!best || e.n > best.n) best = e;
    if (!best) return null; // a greyscale picture: no good accent colour
    const hex = (v) => Math.round(v / best.w).toString(16).padStart(2, '0');
    return `#${hex(best.r)}${hex(best.g)}${hex(best.b)}`;
  };
})();
