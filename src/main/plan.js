/*
 * Driftwall - Windows personalization app
 * Copyright (c) 2026 William (William20100221). Licensed under the MIT License.
 *
 * plan.js - decides which monitors need a wallpaper window, and what it shows.
 *
 * A live wallpaper always needs a window. A monitor with a still picture
 * normally doesn't (Windows shows the picture itself), but when the calendar
 * is shown on that monitor, a window shows the same picture with the calendar
 * card on top. To Windows and to you it looks like the normal wallpaper.
 */
'use strict';

/** Windows fit modes -> how the wallpaper window draws the picture. */
const CSS_FIT = { fill: 'cover', fit: 'contain', stretch: 'stretch', center: 'center', tile: 'cover', span: 'cover' };

/**
 * @param {object} p
 * @param {{displayId: number, item: object|null, live: boolean}[]} p.screens what each monitor shows
 * @param {object|null} p.defaultItem the main live wallpaper
 * @param {Set<number>} p.overlay monitors that show the calendar
 * @param {string} p.staticFit the still wallpaper fit mode (fill, fit...)
 * @param {(displayId: number) => ({file: string, url: string, mtimeMs: number}|null)} p.windowsWallpaper
 *   the picture Windows shows on a monitor that Driftwall has not set
 * @param {(displayId: number) => ({left: number, top: number, width: number, height: number}|null)} [p.spanFor]
 *   for the "span" fit: where all monitors together sit, relative to this monitor
 * @returns {{defaultItem: object|null, byDisplay: Map<number, object>, overlayDisplays: Set<number>}}
 */
function buildLivePlan({ screens, defaultItem, overlay, staticFit, windowsWallpaper, spanFor = () => null }) {
  const byDisplay = new Map();
  for (const x of screens) {
    if (x.item && x.live) {
      byDisplay.set(x.displayId, x.item);
    } else if (overlay.has(x.displayId)) {
      byDisplay.set(x.displayId, stillItemFor(x, staticFit, windowsWallpaper, spanFor));
    }
  }
  return { defaultItem: defaultItem || null, byDisplay, overlayDisplays: new Set([...overlay].filter((id) => byDisplay.has(id))) };
}

/**
 * A still picture shown in a wallpaper window. The id changes when the
 * picture or its fit changes, so the window is rebuilt only then.
 */
function stillItemFor(screen, staticFit, windowsWallpaper, spanFor = () => null) {
  const fit = CSS_FIT[staticFit] || 'cover';
  if (screen.item && screen.item.url) {
    // "Span" stretches one picture across every monitor: show this monitor's part of it.
    const span = staticFit === 'span' ? spanFor(screen.displayId) : null;
    const key = span ? `span-${span.left},${span.top},${span.width}x${span.height}` : fit;
    return { ...screen.item, id: `${screen.item.id}#still-${key}`, still: true, fit, span: span || undefined };
  }
  const win = windowsWallpaper(screen.displayId);
  if (win && win.url) {
    return { id: `windows#${win.file}#${win.mtimeMs || 0}`, kind: 'image', name: 'Windows wallpaper', url: win.url, still: true, fit: 'cover' };
  }
  // A solid colour or a picture that can't be found: a calm gradient instead.
  return { id: 'plain#still', kind: 'plain', name: 'Desktop', still: true, fit: 'cover' };
}

module.exports = { buildLivePlan, stillItemFor, CSS_FIT };
