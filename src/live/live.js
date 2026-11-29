/*
 * Driftwall - Windows personalization app
 * Copyright (c) 2026 William (William20100221). Licensed under the MIT License.
 *
 * live.js - plays one live wallpaper inside the wallpaper window.
 *
 * The main process sends commands through window.liveHost:
 *   { type: 'load', item, options }  show a wallpaper
 *   { type: 'options', options }     change volume / speed / fit / motion
 *   { type: 'pause' } / { type: 'play' }
 */
(function () {
  'use strict';

  const stage = document.getElementById('stage');
  let item = null;
  let options = {};
  let paused = false;
  let sceneRunner = null;

  function clear() {
    if (sceneRunner) { sceneRunner.stop(); sceneRunner = null; }
    stage.innerHTML = '';
    stage.classList.remove('paused');
  }

  function load(newItem, newOptions) {
    clear();
    item = newItem;
    options = newOptions || {};
    stage.dataset.fit = options.fit || 'cover';

    if (item.kind === 'video') {
      const v = document.createElement('video');
      v.src = item.url;
      v.loop = true;
      v.muted = options.muted !== false;
      v.autoplay = true;
      v.playsInline = true;
      v.disablePictureInPicture = true;
      v.volume = clampVolume(options.volume);
      v.playbackRate = options.speed || 1;
      stage.appendChild(v);
      v.play().catch(() => { /* autoplay is allowed in Electron; ignore rare failures */ });
    } else if (item.kind === 'gif' || item.kind === 'image') {
      const img = document.createElement('img');
      img.src = item.url;
      img.alt = '';
      // Slow motion effects only make sense for still pictures.
      if (item.kind === 'image' && options.motion && options.motion !== 'none') img.className = `motion-${options.motion}`;
      stage.appendChild(img);
    } else if (item.kind === 'scene') {
      const canvas = document.createElement('canvas');
      stage.appendChild(canvas);
      sceneRunner = window.DriftwallScenes.runScene(canvas, item.scene, { fps: options.fps });
    } else if (item.kind === 'web') {
      // Web wallpapers run sandboxed: scripts yes, but no access to Driftwall or your files.
      const frame = document.createElement('iframe');
      frame.sandbox = 'allow-scripts';
      frame.src = item.url;
      stage.appendChild(frame);
    }
    setPaused(paused);
  }

  function applyOptions(newOptions) {
    options = { ...options, ...newOptions };
    stage.dataset.fit = options.fit || 'cover';
    const v = stage.querySelector('video');
    if (v) {
      v.muted = options.muted !== false;
      v.volume = clampVolume(options.volume);
      v.playbackRate = options.speed || 1;
    }
    const img = stage.querySelector('img:not(.freeze)');
    if (img && item && item.kind === 'image') img.className = options.motion && options.motion !== 'none' ? `motion-${options.motion}` : '';
    if (sceneRunner) sceneRunner.setFps(options.fps);
  }

  /** Pausing saves CPU/GPU and battery while you're gaming or on battery. */
  function setPaused(p) {
    paused = Boolean(p);
    stage.classList.toggle('paused', paused);
    const v = stage.querySelector('video');
    if (v) { if (paused) v.pause(); else v.play().catch(() => {}); }
    if (sceneRunner) sceneRunner.setPaused(paused);
    // GIFs can't be paused directly, so we cover them with a still snapshot.
    if (item && item.kind === 'gif') {
      const old = stage.querySelector('.freeze');
      if (old) old.remove();
      const img = stage.querySelector('img');
      if (paused && img && img.complete && img.naturalWidth) {
        const c = document.createElement('canvas');
        c.className = 'freeze';
        c.width = img.naturalWidth;
        c.height = img.naturalHeight;
        c.getContext('2d').drawImage(img, 0, 0);
        c.style.objectFit = getComputedStyle(img).objectFit;
        img.style.visibility = 'hidden';
        stage.appendChild(c);
      } else if (img) {
        img.style.visibility = '';
      }
    }
  }

  function clampVolume(v) {
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0.5;
  }

  window.liveHost.onCommand((cmd) => {
    if (cmd.type === 'load') load(cmd.item, cmd.options);
    else if (cmd.type === 'options') applyOptions(cmd.options);
    else if (cmd.type === 'pause') setPaused(true);
    else if (cmd.type === 'play') setPaused(false);
  });
})();
