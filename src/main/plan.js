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
const CSS_FIT = { fill: 'cover', fit: 'contain', stretch: 'stretch', center: 'center', tile: 'tile', span: 'cover' };

/**
 * @param {object} p
 * @param {{displayId: number, item: object|null, live: boolean}[]} p.screens what each monitor shows
 * @param {object|null} p.defaultItem the main live wallpaper
 * @param {Set<number>} p.overlay monitors that show the calendar
 * @param {string} p.staticFit the still wallpaper fit mode Windows uses (fill, fit...)
 * @param {string} [p.background] the Windows background colour ("#rrggbb"), seen around a picture that doesn't fill the screen
 * @param {(displayId: number) => ({file: string, url: string, mtimeMs: number}|null)} p.windowsWallpaper
 *   the picture Windows shows on a monitor that Driftwall has not set
 * @param {(displayId: number) => ({left: number, top: number, width: number, height: number}|null)} [p.spanFor]
 *   for the "span" fit: where all monitors together sit, relative to this monitor
 * @returns {{defaultItem: object|null, byDisplay: Map<number, object>, overlayDisplays: Set<number>}}
 */
function buildLivePlan({ screens, defaultItem, overlay, staticFit, background = '', windowsWallpaper, spanFor = () => null }) {
  const byDisplay = new Map();
  for (const x of screens) {
    if (x.item && x.live) {
      byDisplay.set(x.displayId, x.item);
    } else if (overlay.has(x.displayId)) {
      byDisplay.set(x.displayId, stillItemFor(x, staticFit, windowsWallpaper, spanFor, background));
    }
  }
  return { defaultItem: defaultItem || null, byDisplay, overlayDisplays: new Set([...overlay].filter((id) => byDisplay.has(id))) };
}

/**
 * A still picture shown in a wallpaper window, drawn the way Windows draws it
 * (same fit, same background colour around it). The id changes when the
 * picture, its fit or the colour changes, so the window is rebuilt only then.
 */
function stillItemFor(screen, staticFit, windowsWallpaper, spanFor = () => null, background = '') {
  const fit = CSS_FIT[staticFit] || 'cover';
  const bg = /^#[0-9a-f]{6}$/i.test(background) ? background.toLowerCase() : '';
  // "Span" stretches one picture across every monitor: show this monitor's part of it.
  const span = staticFit === 'span' ? spanFor(screen.displayId) : null;
  const key = `${span ? `span-${span.left},${span.top},${span.width}x${span.height}` : fit}${bg ? `-${bg}` : ''}`;
  const look = { still: true, fit, bg: bg || undefined, span: span || undefined };
  if (screen.item && screen.item.url) {
    return { ...screen.item, ...look, id: `${screen.item.id}#still-${key}` };
  }
  const win = windowsWallpaper(screen.displayId);
  if (win && win.url) {
    return { id: `windows#${win.file}#${win.mtimeMs || 0}#${key}`, kind: 'image', name: 'Windows wallpaper', url: win.url, ...look };
  }
  // A solid colour (or a picture that can't be found): that colour, or a calm gradient.
  return { id: `plain#still${bg ? `-${bg}` : ''}`, kind: 'plain', name: 'Desktop', still: true, fit: 'cover', bg: bg || undefined };
}

module.exports = { buildLivePlan, stillItemFor, CSS_FIT };
