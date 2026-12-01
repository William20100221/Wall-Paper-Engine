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
 *   { type: 'pointer', x, y }        mouse position (0..1) for parallax
 *   { type: 'calendar', data }       show (or with null, hide) the calendar card
 * Items marked `still` are plain pictures shown under the calendar card: they
 * never move. Problems (a video that can't be decoded, a missing file) are sent back with
 * liveHost.report() so the app can explain them instead of showing black.
 */
(function () {
  'use strict';

  const stage = document.getElementById('stage');
  let item = null;
  let options = {};
  let paused = false;
  let sceneRunner = null;
  let layer = null; // wrapper that moves with the mouse

  const VIDEO_ERRORS = {
    1: 'Playback was stopped.',
    2: 'The video file could not be read. Is it on a drive that was unplugged?',
    3: 'The video is damaged or uses a codec this PC can\'t decode.',
    4: 'This video format can\'t be played. HEVC (H.265) videos and some MKV files often fail. Convert it to MP4 (H.264) or WebM, for example with the free HandBrake app.',
  };

  function report(message) {
    try { window.liveHost.report('error', message); } catch { /* not in the app */ }
  }

  function clear() {
    if (sceneRunner) { sceneRunner.stop(); sceneRunner = null; }
    stage.innerHTML = '';
    stage.classList.remove('paused');
    layer = null;
  }

  function load(newItem, newOptions) {
    clear();
    item = newItem;
    options = newOptions || {};
    stage.dataset.fit = item.fit || options.fit || 'cover';
    // The Windows background colour shows around a picture that doesn't fill the screen.
    stage.style.backgroundColor = item.still && item.bg ? item.bg : '';
    layer = document.createElement('div');
    layer.className = 'layer';
    stage.appendChild(layer);

    if (item.kind === 'video') {
      const v = document.createElement('video');
      v.loop = true;
      v.muted = options.muted !== false;
      v.autoplay = true;
      v.playsInline = true;
      v.disablePictureInPicture = true;
      v.volume = clampVolume(options.volume);
      v.addEventListener('error', () => report(VIDEO_ERRORS[v.error && v.error.code] || 'The video could not be played.'));
      v.src = item.url;
      v.defaultPlaybackRate = options.speed || 1; // survives the video (re)loading
      v.playbackRate = options.speed || 1;
      layer.appendChild(v);
      v.play().catch(() => { /* autoplay is allowed in Electron; errors arrive via the error event */ });
    } else if (item.kind === 'gif' || item.kind === 'image') {
      const img = document.createElement('img');
      img.alt = '';
      img.addEventListener('error', () => report('The picture could not be opened. It may have been moved or damaged.'));
      img.src = item.url;
      if (item.span) {
        // One picture across all monitors ("Span"): place this monitor's part.
        Object.assign(img.style, {
          left: `${item.span.left}px`, top: `${item.span.top}px`, width: `${item.span.width}px`, height: `${item.span.height}px`, objectFit: 'cover',
        });
      } else if (item.still && (item.fit === 'center' || item.fit === 'tile')) {
        // Windows draws "Center" and "Tile" pictures at their real size in pixels.
        img.addEventListener('load', () => placeActualSize(img, item));
      }
      // Slow motion effects only make sense for still pictures.
      if (item.kind === 'image' && !item.still && options.motion && options.motion !== 'none') img.className = `motion-${options.motion}`;
      layer.appendChild(img);
    } else if (item.kind === 'plain') {
      // The Windows background is a solid colour (or the picture is missing).
      const plain = Object.assign(document.createElement('div'), { className: 'plain' });
      // With a known Windows background colour, show exactly that colour.
      if (item.bg) plain.style.background = item.bg;
      layer.appendChild(plain);
    } else if (item.kind === 'scene') {
      const canvas = document.createElement('canvas');
      layer.appendChild(canvas);
      sceneRunner = window.DriftwallScenes.runScene(canvas, item.scene, { fps: options.fps });
    } else if (item.kind === 'web') {
      // Web wallpapers run sandboxed: scripts yes, but no access to Driftwall or
      // your files. Internet access is blocked by the app unless you allow it.
      const frame = document.createElement('iframe');
      frame.sandbox = 'allow-scripts';
      frame.src = item.url;
      layer.appendChild(frame);
    }
    applyMouseEffects();
    setPaused(paused);
  }

  /** "Center" and "Tile": one picture pixel per screen pixel, like Windows. */
  function placeActualSize(img, it) {
    const dpr = window.devicePixelRatio || 1;
    const w = img.naturalWidth / dpr;
    const h = img.naturalHeight / dpr;
    if (!w || !h) return;
    if (it.fit === 'center') {
      Object.assign(img.style, {
        inset: 'auto', left: `calc(50% - ${w / 2}px)`, top: `calc(50% - ${h / 2}px)`, width: `${w}px`, height: `${h}px`, objectFit: 'fill',
      });
    } else {
      img.style.visibility = 'hidden';
      Object.assign(img.parentNode.style, {
        backgroundImage: `url(${JSON.stringify(it.url)})`, backgroundRepeat: 'repeat', backgroundSize: `${w}px ${h}px`, backgroundPosition: '0 0',
      });
    }
  }

  function applyOptions(newOptions) {
    options = { ...options, ...newOptions };
    stage.dataset.fit = (item && item.fit) || options.fit || 'cover';
    const v = stage.querySelector('video');
    if (v) {
      v.muted = options.muted !== false;
      v.volume = clampVolume(options.volume);
      v.defaultPlaybackRate = options.speed || 1;
      v.playbackRate = options.speed || 1;
    }
    const img = stage.querySelector('img');
    if (img && item && item.kind === 'image' && !item.still) img.className = options.motion && options.motion !== 'none' ? `motion-${options.motion}` : '';
    if (sceneRunner) sceneRunner.setFps(options.fps);
    applyMouseEffects();
  }

  /** Web pages handle the mouse themselves, so parallax is for everything else. */
  function applyMouseEffects() {
    const on = Boolean(options.mouseEffects) && item && item.kind !== 'web' && !item.still;
    stage.classList.toggle('parallax', on);
    if (!on) {
      stage.style.removeProperty('--px');
      stage.style.removeProperty('--py');
      if (sceneRunner) sceneRunner.setPointer(null);
    }
  }

  function pointer(x, y) {
    if (!options.mouseEffects || !item || item.kind === 'web' || item.still) return;
    // -0.5..0.5 from the centre; CSS turns this into a small shift.
    stage.style.setProperty('--px', (Math.max(0, Math.min(1, x)) - 0.5).toFixed(3));
    stage.style.setProperty('--py', (Math.max(0, Math.min(1, y)) - 0.5).toFixed(3));
    if (sceneRunner) sceneRunner.setPointer(Math.max(0, Math.min(1, x)), Math.max(0, Math.min(1, y)));
  }

  /** Pausing saves CPU/GPU and battery while you're gaming or on battery. */
  function setPaused(p) {
    const wasPaused = paused;
    paused = Boolean(p);
    stage.classList.toggle('paused', paused);
    // The calendar is not redrawn while hidden; catch up when visible again.
    if (wasPaused && !paused && window.DriftwallCalendar) window.DriftwallCalendar.refresh();
    const v = stage.querySelector('video');
    if (v) { if (paused) v.pause(); else v.play().catch(() => {}); }
    if (sceneRunner) sceneRunner.setPaused(paused);
    // GIFs can't be paused directly, so we cover them with a still snapshot.
    if (item && item.kind === 'gif' && layer) {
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
        layer.appendChild(c);
      } else if (img) {
        img.style.visibility = '';
        // Paused before the GIF finished loading: freeze it once it has.
        if (paused && !img.complete) img.addEventListener('load', () => { if (paused) setPaused(true); }, { once: true });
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
    else if (cmd.type === 'pointer') pointer(cmd.x, cmd.y);
    else if (cmd.type === 'calendar' && window.DriftwallCalendar) window.DriftwallCalendar.show(cmd.data);
  });
  window.DriftwallCalendar && window.DriftwallCalendar.setPausedCheck(() => paused);
})();
