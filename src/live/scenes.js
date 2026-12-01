/*
 * Driftwall - Windows personalization app
 * Copyright (c) 2026 William (William20100221). Licensed under the MIT License.
 *
 * scenes.js - the built-in animated wallpapers, drawn with the Canvas API.
 *
 * Each scene is a factory: create(width, height) returns { draw(ctx, t) },
 * where t is the time in seconds. Scenes are drawn at reduced resolution and
 * scaled up by the browser, which keeps them smooth and light on the GPU and
 * gives the soft, blurred look for free. The same file is used by the live
 * wallpaper window and for the animated previews in the app.
 */
(function (global) {
  'use strict';

  /** Small deterministic random generator so scenes look the same each run. */
  function rng(seed) {
    let s = seed >>> 0;
    return function () {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const scenes = {
    /** Slow, glowing colour ribbons, like the northern lights. */
    aurora: {
      name: 'Aurora Flow',
      scale: 0.25,
      create(w, h) {
        const rand = rng(7);
        const colors = ['#5b5bd6', '#22d3ee', '#a855f7', '#10b981', '#f472b6'];
        const blobs = colors.map((c, i) => ({
          c,
          r: (0.35 + rand() * 0.35) * Math.max(w, h),
          ax: 0.2 + rand() * 0.6,
          ay: 0.2 + rand() * 0.6,
          sx: 0.03 + rand() * 0.05,
          sy: 0.02 + rand() * 0.05,
          p: i * 1.7,
        }));
        return {
          draw(ctx, t, pointer) {
            const g = ctx.createLinearGradient(0, 0, 0, h);
            g.addColorStop(0, '#070816');
            g.addColorStop(1, '#0d1028');
            ctx.globalCompositeOperation = 'source-over';
            ctx.fillStyle = g;
            ctx.fillRect(0, 0, w, h);
            ctx.globalCompositeOperation = 'lighter';
            for (const b of blobs) {
              const x = w * (b.ax + 0.25 * Math.sin(t * b.sx * 2 + b.p));
              const y = h * (b.ay + 0.2 * Math.cos(t * b.sy * 2 + b.p * 1.3));
              const rg = ctx.createRadialGradient(x, y, 0, x, y, b.r);
              rg.addColorStop(0, hexA(b.c, 0.55));
              rg.addColorStop(1, hexA(b.c, 0));
              ctx.fillStyle = rg;
              ctx.fillRect(0, 0, w, h);
            }
            if (pointer && pointer.active) {
              // A soft glow that follows the mouse.
              const px = pointer.x * w;
              const py = pointer.y * h;
              const rg = ctx.createRadialGradient(px, py, 0, px, py, Math.max(w, h) * 0.28);
              rg.addColorStop(0, 'rgba(165,180,252,0.22)');
              rg.addColorStop(1, 'rgba(165,180,252,0)');
              ctx.fillStyle = rg;
              ctx.fillRect(0, 0, w, h);
            }
            ctx.globalCompositeOperation = 'source-over';
          },
        };
      },
    },

    /** Stars gently flying towards you. */
    starfield: {
      name: 'Starfield Drift',
      scale: 0.75,
      create(w, h) {
        const rand = rng(42);
        const stars = Array.from({ length: Math.round((w * h) / 2200) }, () => ({
          x: rand() * 2 - 1, y: rand() * 2 - 1, z: rand(), tw: rand() * 6.28,
        }));
        let last = 0;
        return {
          draw(ctx, t, pointer) {
            const dt = Math.min(0.1, t - last || 0.016);
            last = t;
            // With mouse effects on, you "steer" towards the pointer.
            const cx = w / 2 + (pointer && pointer.active ? (pointer.x - 0.5) * w * 0.3 : 0);
            const cy = h / 2 + (pointer && pointer.active ? (pointer.y - 0.5) * h * 0.3 : 0);
            const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(w, h) * 0.7);
            g.addColorStop(0, '#141432');
            g.addColorStop(1, '#03030a');
            ctx.fillStyle = g;
            ctx.fillRect(0, 0, w, h);
            const f = Math.max(w, h) * 0.5;
            for (const s of stars) {
              s.z -= dt * 0.04;
              if (s.z <= 0.02) { s.z = 1; s.x = Math.random() * 2 - 1; s.y = Math.random() * 2 - 1; }
              const px = cx + (s.x / s.z) * f * 0.5;
              const py = cy + (s.y / s.z) * f * 0.5;
              if (px < 0 || py < 0 || px > w || py > h) continue;
              const size = (1 - s.z) * 2.2 + 0.3;
              const a = (1 - s.z) * (0.75 + 0.25 * Math.sin(t * 2 + s.tw));
              ctx.fillStyle = `rgba(220,228,255,${a.toFixed(3)})`;
              ctx.beginPath();
              ctx.arc(px, py, size, 0, Math.PI * 2);
              ctx.fill();
            }
          },
        };
      },
    },

    /** Layered pastel waves rolling slowly. */
    waves: {
      name: 'Soft Waves',
      scale: 0.5,
      create(w, h) {
        const layers = [
          { c: '#c7d2fe', y: 0.45, a: 0.06, k: 1.4, s: 0.12 },
          { c: '#a5b4fc', y: 0.55, a: 0.05, k: 1.9, s: -0.1 },
          { c: '#818cf8', y: 0.65, a: 0.045, k: 2.3, s: 0.08 },
          { c: '#6366f1', y: 0.75, a: 0.04, k: 2.9, s: -0.07 },
          { c: '#4f46e5', y: 0.86, a: 0.03, k: 3.4, s: 0.06 },
        ];
        return {
          draw(ctx, t, pointer) {
            const g = ctx.createLinearGradient(0, 0, 0, h);
            g.addColorStop(0, '#fdf2f8');
            g.addColorStop(1, '#e0e7ff');
            ctx.fillStyle = g;
            ctx.fillRect(0, 0, w, h);
            layers.forEach((L, depth) => {
              // Nearer waves move more with the mouse (parallax).
              const shift = pointer && pointer.active ? (pointer.x - 0.5) * 0.04 * (depth + 1) : 0;
              ctx.beginPath();
              ctx.moveTo(0, h);
              for (let x = 0; x <= w; x += 8) {
                const u = x / w + shift;
                const y = h * (L.y + L.a * Math.sin(u * L.k * Math.PI * 2 + t * L.s * 4) + L.a * 0.5 * Math.sin(u * L.k * 5 - t * L.s * 3));
                ctx.lineTo(x, y);
              }
              ctx.lineTo(w, h);
              ctx.closePath();
              ctx.fillStyle = hexA(L.c, 0.55);
              ctx.fill();
            });
          },
        };
      },
    },

    /** Warm out-of-focus lights floating upwards. */
    bokeh: {
      name: 'Bokeh Lights',
      scale: 0.5,
      create(w, h) {
        const rand = rng(99);
        const palette = ['#fbbf24', '#fb7185', '#f97316', '#facc15', '#f472b6'];
        const dots = Array.from({ length: 46 }, () => ({
          x: rand() * w, y: rand() * h, r: (0.02 + rand() * 0.07) * Math.max(w, h),
          v: 4 + rand() * 12, c: palette[Math.floor(rand() * palette.length)], p: rand() * 6.28,
        }));
        let last = 0;
        return {
          draw(ctx, t, pointer) {
            const dt = Math.min(0.1, t - last || 0.016);
            last = t;
            const ox = pointer && pointer.active ? (pointer.x - 0.5) : 0;
            const oy = pointer && pointer.active ? (pointer.y - 0.5) : 0;
            const g = ctx.createLinearGradient(0, 0, w, h);
            g.addColorStop(0, '#1a0b16');
            g.addColorStop(1, '#2a1208');
            ctx.globalCompositeOperation = 'source-over';
            ctx.fillStyle = g;
            ctx.fillRect(0, 0, w, h);
            ctx.globalCompositeOperation = 'lighter';
            for (const d of dots) {
              d.y -= d.v * dt;
              d.x += Math.sin(t * 0.3 + d.p) * 0.15;
              if (d.y < -d.r) { d.y = h + d.r; d.x = Math.random() * w; }
              const a = 0.18 + 0.1 * Math.sin(t + d.p);
              // Big (near) lights move more with the mouse than small (far) ones.
              const x = d.x - ox * d.r * 1.2;
              const y = d.y - oy * d.r * 1.2;
              const rg = ctx.createRadialGradient(x, y, 0, x, y, d.r);
              rg.addColorStop(0, hexA(d.c, a));
              rg.addColorStop(0.7, hexA(d.c, a * 0.6));
              rg.addColorStop(1, hexA(d.c, 0));
              ctx.fillStyle = rg;
              ctx.beginPath();
              ctx.arc(x, y, d.r, 0, Math.PI * 2);
              ctx.fill();
            }
            ctx.globalCompositeOperation = 'source-over';
          },
        };
      },
    },
  };

  function hexA(hex, a) {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
  }

  /**
   * Runs a scene on a canvas until stop() is called.
   * @param {HTMLCanvasElement} canvas
   * @param {string} id scene id
   * @param {{fps?: number, previewScale?: number}} opts
   * @returns {{setPaused, setFps, setPointer, stop}}
   */
  function runScene(canvas, id, opts = {}) {
    const def = scenes[id] || scenes.aurora;
    const ctx = canvas.getContext('2d');
    let instance = null;
    let raf = 0;
    let paused = false;
    let stopped = false;
    let lastFrame = 0;
    let clock = 0; // scene time, which stops while paused
    let lastNow = performance.now();
    // Mouse position (0..1), eased so scenes glide instead of jumping.
    const pointer = { x: 0.5, y: 0.5, active: false };
    const target = { x: 0.5, y: 0.5 };
    const fps = () => Math.max(5, Math.min(60, opts.fps || 30));

    function resize() {
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(16, Math.round(rect.width * def.scale * (opts.previewScale || 1)));
      const h = Math.max(16, Math.round(rect.height * def.scale * (opts.previewScale || 1)));
      if (w !== canvas.width || h !== canvas.height || !instance) {
        canvas.width = w;
        canvas.height = h;
        instance = def.create(w, h);
      }
    }

    function frame(now) {
      if (paused || stopped) { raf = 0; return; } // no more frames until play
      raf = requestAnimationFrame(frame);
      const delta = (now - lastNow) / 1000;
      lastNow = now;
      clock += Math.min(delta, 0.25);
      if (now - lastFrame < 1000 / fps() - 2) return;
      lastFrame = now;
      if (pointer.active) {
        pointer.x += (target.x - pointer.x) * 0.12;
        pointer.y += (target.y - pointer.y) * 0.12;
      }
      resize();
      instance.draw(ctx, clock, pointer);
    }

    resize();
    instance.draw(ctx, 0);
    raf = requestAnimationFrame(frame);
    return {
      /** Paused scenes stop asking for frames, so they use no CPU at all. */
      setPaused(p) {
        paused = Boolean(p);
        if (paused) {
          if (raf) cancelAnimationFrame(raf);
          raf = 0;
        } else if (!raf && !stopped) {
          lastNow = performance.now(); // don't jump ahead by the paused time
          raf = requestAnimationFrame(frame);
        }
      },
      setFps(v) { opts.fps = v; },
      /** x, y: 0..1 across the screen, or null to turn mouse effects off. */
      setPointer(x, y) {
        if (x === null || x === undefined) { pointer.active = false; return; }
        if (!pointer.active) { pointer.x = x; pointer.y = y; }
        pointer.active = true;
        target.x = x;
        target.y = y;
      },
      stop() { stopped = true; cancelAnimationFrame(raf); raf = 0; },
    };
  }

  global.DriftwallScenes = { scenes, runScene };
})(typeof window !== 'undefined' ? window : globalThis);
