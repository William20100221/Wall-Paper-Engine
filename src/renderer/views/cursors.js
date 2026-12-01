/*
 * Driftwall - Windows personalization app
 * Copyright (c) 2026 William (William20100221). Licensed under the MIT License.
 *
 * views/cursors.js - cursor sets: try, apply, edit each pointer, change the
 * pointer size, import packs, and the "make a cursor from any picture" tool.
 */
(function () {
  'use strict';
  const DW = window.DW;
  const { h } = DW;
  const PREVIEW_ROLES = ['Arrow', 'Hand', 'IBeam', 'Wait'];

  const cursorItems = () => DW.state.library.items.filter((i) => i.kind === 'cursor');
  const roleInfo = (id) => DW.state.cursorRoles.find((r) => r.id === id) || { id, label: id, hotspot: 'top-left' };

  const isAni = (item) => Boolean(item && item.file && item.file.toLowerCase().endsWith('.ani'));

  function tile(item, big) {
    if (!item) return h('div', { class: `cursor-tile ${big ? 'big' : ''}`, title: 'Windows default' }, h('span', { class: 'none' }, 'Default'));
    // Browsers can't draw .ani files, so animated cursors show their frames
    // (extracted by the app as small .cur files) one after another.
    const img = h('img', {
      src: item.previewUrl || item.url, alt: '', draggable: false,
      onerror: (e) => { e.target.replaceWith(h('span', { class: 'none' }, isAni(item) ? 'Animated' : '?')); },
    });
    if (item.animated && item.frameUrls && item.frameUrls.length > 1) animate(img, item);
    return h('div', { class: `cursor-tile ${big ? 'big' : ''}`, title: item.name }, img,
      isAni(item) ? h('span', { class: 'ani-badge', title: 'Animated cursor' }, DW.icon('play')) : null);
  }

  // One shared timer plays every animated cursor tile on the page.
  const playing = new Set();
  let ticker = null;
  function animate(img, item) {
    img._ani = { item, frame: 0, next: performance.now() + (item.frameDelays[0] || 100), born: performance.now() };
    playing.add(img);
    if (!ticker) ticker = setInterval(tick, 30);
  }
  function tick() {
    const now = performance.now();
    for (const img of playing) {
      const a = img._ani;
      if (!img.isConnected) {
        // Gone from the page (or never shown within 5 s): stop animating it.
        if (a.shown || now - a.born > 5000) playing.delete(img);
        continue;
      }
      a.shown = true;
      if (now < a.next) continue;
      a.frame = (a.frame + 1) % a.item.frameUrls.length;
      img.src = a.item.frameUrls[a.frame];
      a.next = now + (a.item.frameDelays[a.frame] || 100);
    }
    if (!playing.size) { clearInterval(ticker); ticker = null; }
  }
  DW.cursorTile = tile;

  /** CSS `cursor` value so you can try a cursor right inside the app. */
  function cssCursor(item, fallback) {
    if (!item) return fallback;
    if (isAni(item)) return item.previewUrl ? `url("${item.previewUrl}"), ${fallback}` : fallback; // first frame
    return `url("${item.url}"), ${fallback}`;
  }

  function setCard(set, state) {
    const active = state.settings.cursors.activeSetId === set.id;
    const count = Object.keys(set.roles).length;
    return h('div', { class: `card set-card ${active ? 'active' : ''}`, onclick: () => openEditor(set.id) },
      h('div', { class: 'set-previews' }, PREVIEW_ROLES.map((r) => tile(DW.item(set.roles[r])))),
      h('div', { class: 'row' },
        h('div', { style: { flex: 1, minWidth: 0 } },
          h('h3', { style: { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, set.name),
          h('div', { class: 'subtle' }, `${count} of ${state.cursorRoles.length} pointers`, set.source === 'builtin' ? ' · Built in' : '')),
        active ? h('span', { class: 'badge success' }, DW.icon('check'), 'In use')
          : h('button', { class: 'btn sm primary', onclick: (e) => { e.stopPropagation(); applySet(set.id, e.currentTarget); } }, 'Apply')));
  }

  function applySet(id, button) {
    return DW.run(() => DW.api.cursors.applySet(id), { button, success: 'Cursors changed' });
  }

  // ---- Set editor (drawer) ---------------------------------------------------------
  function openEditor(setId) {
    const set = DW.state.library.cursorSets.find((s) => s.id === setId);
    if (!set) return;
    const options = [{ value: '', label: 'Windows default' }, ...cursorItems().map((i) => ({ value: i.id, label: i.name }))];

    const save = (roles) => DW.run(() => DW.api.cursors.saveSet({ id: set.id, roles })).then(() => setTimeout(() => openEditor(set.id), 30));

    const rows = DW.state.cursorRoles.map((role) => {
      const item = DW.item(set.roles[role.id]);
      return h('div', { class: 'role-row' }, tile(item),
        h('div', { class: 'grow' },
          h('div', { class: 'title' }, role.label),
          DW.select(options, set.roles[role.id] || '', (v) => {
            const roles = { ...set.roles };
            if (v) roles[role.id] = v; else delete roles[role.id];
            save(roles);
          }, { 'aria-label': `Cursor for ${role.label}`, style: { height: '32px', marginTop: '4px', fontSize: '12.5px' } })),
        h('button', { class: 'btn ghost icon sm', title: 'Make this pointer from a picture', onclick: () => openMaker({ role: role.id, setId: set.id }) }, DW.icon('wand')));
    });

    DW.drawer({
      title: 'Edit cursor set',
      body: h('div', { class: 'stack' },
        h('div', { class: 'field' }, h('label', null, 'Name'),
          h('input', { class: 'input', value: set.name, onchange: (e) => DW.run(() => DW.api.cursors.saveSet({ id: set.id, name: e.target.value.trim() || set.name })) })),
        h('div', { class: 'row' },
          h('button', { class: 'btn primary', style: { flex: 1 }, onclick: (e) => applySet(set.id, e.currentTarget) }, DW.icon('check'), 'Apply this set'),
          h('button', {
            class: 'btn danger', onclick: async () => {
              if (await DW.confirm({ title: 'Delete this set?', message: 'The cursor files stay in your library.', confirmLabel: 'Delete', danger: true })) {
                DW.closeDrawer();
                DW.run(() => DW.api.cursors.removeSet(set.id));
              }
            },
          }, DW.icon('trash'))),
        h('p', { class: 'subtle' }, 'Pick a file for each pointer. Anything left on "Windows default" keeps the normal look.'),
        h('div', { class: 'stack', style: { gap: '8px' } }, rows)),
    });
  }

  // ---- Cursor maker (modal) ------------------------------------------------------------
  /**
   * @param {object} opts
   * @param {string} [opts.src]     image data URL to start from (e.g. AI result)
   * @param {string} [opts.role]    pointer role to make
   * @param {string} [opts.setId]   set to put the new cursor in
   * @param {string} [opts.prompt]  AI prompt, stored with the cursor
   * @param {string} [opts.name]
   */
  function openMaker(opts = {}) {
    const T = DW.cursorTools;
    const st = {
      src: opts.src || null, role: opts.role || 'Arrow', removeBg: true, tolerance: 40, canvas: null, hotspot: { x: 0, y: 0 }, name: opts.name || '',
      rawFrames: null, // decoded GIF frames, if the picture is animated
      frames: null, // prepared frames
    };
    const previewHost = h('div', { class: 'row', style: { alignItems: 'flex-start', gap: '20px' } });
    const fileInput = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif,image/bmp', style: { display: 'none' },
      onchange: (e) => { const f = e.target.files[0]; if (f) readFile(f); } });

    function readFile(f) {
      const r = new FileReader();
      r.onload = async () => {
        st.src = r.result;
        if (!st.name) st.name = f.name.replace(/\.[^.]+$/, '');
        nameInput.value = st.name;
        // An animated GIF becomes an animated (.ani) cursor.
        st.rawFrames = null;
        try { st.rawFrames = await T.decodeGifFrames(st.src); } catch { st.rawFrames = null; }
        rebuild(true);
      };
      r.readAsDataURL(f);
    }

    async function rebuild(resetHotspot) {
      if (!st.src) {
        previewHost.replaceChildren(h('div', {
          class: 'dropzone', style: { flex: 1 }, onclick: () => fileInput.click(),
          ondragover: (e) => { e.preventDefault(); e.currentTarget.classList.add('over'); },
          ondragleave: (e) => e.currentTarget.classList.remove('over'),
          ondrop: (e) => { e.preventDefault(); e.stopPropagation(); const f = e.dataTransfer.files[0]; if (f) readFile(f); },
        }, DW.icon('upload'), h('b', null, 'Choose a picture'), h('span', { class: 'subtle' }, 'PNG with a transparent background works best')));
        return;
      }
      const anchor = T.anchorFor(roleInfo(st.role).hotspot);
      try {
        if (st.rawFrames) {
          st.frames = T.prepareFrames(st.rawFrames, { removeBg: st.removeBg, tolerance: st.tolerance, anchor });
          st.canvas = st.frames[0].canvas;
        } else {
          st.frames = null;
          st.canvas = await T.prepare(st.src, { removeBg: st.removeBg, tolerance: st.tolerance, anchor });
        }
      } catch (err) {
        DW.toast(err.message, 'error');
        return;
      }
      if (resetHotspot) st.hotspot = T.defaultHotspot(st.canvas, roleInfo(st.role).hotspot);
      drawPreview();
    }

    function drawPreview() {
      const big = T.resizeTo(st.canvas, 240);
      if (st.frames) playFrames(big, st.frames);
      const dot = h('div', { class: 'hotspot-dot', style: { left: `${st.hotspot.x * 100}%`, top: `${st.hotspot.y * 100}%` } });
      const box = h('div', {
        class: 'hotspot-canvas cursor-tile', title: 'Click to set the exact point that clicks',
        onclick: (e) => {
          const r = e.currentTarget.getBoundingClientRect();
          st.hotspot = { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
          drawPreview();
        },
      }, big, dot);
      const sizes = h('div', { class: 'size-previews' }, [32, 48, 64].map((s) => {
        const c = T.resizeTo(st.canvas, s);
        return h('figure', null, h('div', { class: 'cursor-tile', style: { width: `${s + 20}px`, height: `${s + 20}px` } }, c), `${s}px`);
      }));
      previewHost.replaceChildren(box, h('div', { class: 'stack', style: { flex: 1 } },
        h('div', null, h('h3', null, 'Click point'), h('p', { class: 'subtle' }, 'The red dot is the exact pixel that clicks. Click the picture to move it.')),
        st.frames ? h('span', { class: 'badge', style: { justifySelf: 'start' } }, DW.icon('play'), `Animated: ${st.frames.length} frames, saved as .ani`) : null,
        sizes,
        h('button', { class: 'btn sm ghost', style: { justifySelf: 'start' }, onclick: () => fileInput.click() }, DW.icon('image'), 'Use another picture')));
    }

    /** Plays the prepared animation frames in the big preview. */
    function playFrames(canvas, frames) {
      const small = frames.map((f) => T.resizeTo(f.canvas, canvas.width));
      let i = 0;
      const ctx = canvas.getContext('2d');
      const step = () => {
        if (!canvas.isConnected && i > 0) return; // preview closed or redrawn
        i += 1;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(small[i % small.length], 0, 0);
        setTimeout(step, frames[i % frames.length].delayMs);
      };
      setTimeout(step, frames[0].delayMs);
    }

    const nameInput = h('input', { class: 'input', value: st.name, placeholder: 'My cursor', oninput: (e) => { st.name = e.target.value; } });

    async function save(useNow, button) {
      if (!st.canvas) { DW.toast('Choose a picture first.', 'error'); return; }
      const payload = { name: st.name || `${roleInfo(st.role).label} cursor`, role: st.role, hotspot: st.hotspot, prompt: opts.prompt };
      if (st.frames) payload.frames = st.frames.map((f) => ({ images: T.toCursorImages(f.canvas), delayMs: f.delayMs }));
      else payload.images = T.toCursorImages(st.canvas);
      const item = await DW.run(() => DW.api.cursors.createFromPixels(payload), { button });
      if (!item) return;
      if (useNow || opts.setId) await putInSet(item, st.role, opts.setId, useNow);
      else DW.toast('Cursor saved to your library', 'success');
      m.close();
      if (opts.setId) setTimeout(() => openEditor(opts.setId), 60);
    }

    const m = DW.modal({
      title: 'Make a cursor',
      description: 'Turn any picture into a crisp Windows cursor in every size. Animated GIFs become animated cursors.',
      body: h('div', { class: 'stack' }, fileInput,
        h('div', { class: 'grid-2' },
          h('div', { class: 'field' }, h('label', null, 'Name'), nameInput),
          h('div', { class: 'field' }, h('label', null, 'Use it for'),
            DW.select(DW.state.cursorRoles.map((r) => ({ value: r.id, label: r.label })), st.role, (v) => { st.role = v; if (st.src) rebuild(true); }))),
        h('div', { class: 'row wrap' },
          DW.toggle(st.removeBg, (v) => { st.removeBg = v; rebuild(false); }, 'Remove background'), h('span', null, 'Remove plain background'),
          h('div', { class: 'spacer' }),
          h('span', { class: 'subtle' }, 'Strength'),
          DW.slider({ min: 5, max: 120, step: 5, value: st.tolerance, label: 'Background removal strength', onchange: (v) => { st.tolerance = v; rebuild(false); } })),
        previewHost),
      footer: [
        h('button', { class: 'btn', onclick: (e) => save(false, e.currentTarget) }, opts.setId ? 'Add to set' : 'Save to library'),
        h('button', { class: 'btn primary', onclick: (e) => save(true, e.currentTarget) }, DW.icon('check'), 'Save and use now'),
      ],
    });
    rebuild(true);
  }
  DW.openCursorMaker = openMaker;

  /**
   * Puts a new cursor into a set. Without a target set, we use (or create) a
   * personal set based on the one in use, so built-in sets stay untouched.
   */
  async function putInSet(item, role, setId, apply) {
    const sets = DW.state.library.cursorSets;
    let set = setId && sets.find((s) => s.id === setId);
    if (!set) {
      const active = sets.find((s) => s.id === DW.state.settings.cursors.activeSetId);
      set = active && active.source === 'custom' ? active : null;
      if (!set) set = sets.find((s) => s.source === 'custom' && s.name === 'My cursors');
      if (!set) set = { name: 'My cursors', roles: active ? { ...active.roles } : {} };
    }
    const saved = await DW.run(() => DW.api.cursors.saveSet({ id: set.id, name: set.name, roles: { ...set.roles, [role]: item.id } }));
    if (saved && apply) await applySet(saved.id);
  }
  DW.putCursorInSet = putInSet;

  // ---- Page ----------------------------------------------------------------------------
  function render(state) {
    const sets = state.library.cursorSets;
    const activeSet = sets.find((s) => s.id === state.settings.cursors.activeSetId);
    const tryItem = (role) => (activeSet ? DW.item(activeSet.roles[role]) : null);

    const tryCard = h('div', { class: 'card card-pad' },
      h('div', { class: 'card-head' },
        h('div', null, h('h2', null, 'Try it'), h('p', null, activeSet ? `Using "${activeSet.name}". Move your mouse over the boxes.` : 'You are using the Windows cursors.'))),
      h('div', { class: 'try-area' },
        h('div', { class: 'try-spot', style: { cursor: cssCursor(tryItem('Arrow'), 'default') } }, 'Normal'),
        h('div', { class: 'try-spot', style: { cursor: cssCursor(tryItem('Hand'), 'pointer') } }, 'Link'),
        h('div', { class: 'try-spot', style: { cursor: cssCursor(tryItem('IBeam'), 'text') } }, 'Text')));

    const sizeCard = h('div', { class: 'card' },
      h('div', { class: 'card-pad', style: { paddingBottom: '4px' } }, h('h2', null, 'Size & reset')),
      h('div', { class: 'list' },
        DW.listRow({
          icon: 'resize', title: 'Pointer size', desc: 'Bigger pointers are easier to see',
          control: DW.slider({ min: 32, max: 256, step: 16, value: state.settings.cursors.size || 32, label: 'Pointer size', format: (v) => `${v}px`, onchange: (v) => DW.run(() => DW.api.cursors.setSize(v), { success: 'Pointer size changed' }) }),
        }),
        DW.listRow({
          icon: 'undo', title: 'Restore my original cursors', desc: 'Exactly what you had before Driftwall',
          control: h('button', { class: 'btn sm', disabled: !state.settings.cursors.backup, onclick: (e) => DW.run(() => DW.api.cursors.restoreBackup(), { button: e.currentTarget, success: 'Original cursors restored' }) }, 'Restore'),
        }),
        DW.listRow({
          icon: 'monitor', title: 'Windows default', desc: 'The standard Windows look and size',
          control: h('button', { class: 'btn sm', onclick: (e) => DW.run(() => DW.api.cursors.resetDefault(), { button: e.currentTarget, success: 'Back to the Windows cursors' }) }, 'Reset'),
        })));

    const loose = cursorItems().sort((a, b) => b.addedAt - a.addedAt);

    return h('div', null,
      h('div', { class: 'page-head' },
        h('div', null, h('h1', null, 'Cursors'), h('p', null, 'Change every Windows pointer, from the arrow to the busy spinner.')),
        h('div', { class: 'page-actions' },
          h('button', { class: 'btn', onclick: async (e) => { const r = await DW.run(() => DW.api.library.pickCursorFolder(), { button: e.currentTarget }); if (r) DW.reportImport(r); } }, DW.icon('folder'), 'Import pack folder'),
          h('button', { class: 'btn', onclick: async (e) => { const r = await DW.run(() => DW.api.library.pickFiles('cursor'), { button: e.currentTarget }); if (r) DW.reportImport(r); } }, DW.icon('upload'), 'Import files'),
          h('button', { class: 'btn tonal', onclick: () => DW.go('ai', { kind: 'cursor' }) }, DW.icon('sparkles'), 'Create with AI'),
          h('button', { class: 'btn primary', onclick: () => openMaker() }, DW.icon('wand'), 'Make from picture'))),
      h('div', { class: 'split even' }, tryCard, sizeCard),
      h('div', { class: 'section-title' }, h('h2', null, 'Cursor sets'),
        h('button', { class: 'btn ghost sm', onclick: () => DW.run(() => DW.api.cursors.saveSet({ name: 'New set', roles: {} })).then((s) => s && setTimeout(() => openEditor(s.id), 60)) }, DW.icon('plus'), 'New set')),
      sets.length ? h('div', { class: 'set-grid' }, sets.map((s) => setCard(s, state)))
        : h('div', { class: 'empty card' }, h('div', { class: 'empty-art' }, DW.icon('cursor')), h('h3', null, 'No cursor sets yet'), h('p', null, 'Import a pack, or make one from a picture.')),
      h('div', { class: 'section-title' }, h('h2', null, 'All cursor files'), h('span', { class: 'subtle' }, `${loose.length} files`)),
      loose.length ? h('div', { class: 'role-list' }, loose.map((i) => h('div', { class: 'role-row' }, tile(i),
        h('div', { class: 'grow' }, h('div', { class: 'title' }, i.name), h('div', { class: 'desc' }, i.role ? roleInfo(i.role).label : 'Not assigned', i.source === 'ai' ? ' · AI' : '')),
        h('button', { class: 'btn sm tonal', title: `Use as ${i.role ? roleInfo(i.role).label : 'normal pointer'}`, onclick: () => putInSet(i, i.role || 'Arrow', null, true) }, 'Use'),
        i.source !== 'builtin' ? h('button', {
          class: 'btn ghost icon sm', title: 'Delete',
          onclick: async () => {
            const ok = await DW.confirm({
              title: 'Delete this cursor?',
              message: `"${i.name}" will be removed from your library and from any cursor set that uses it.`,
              confirmLabel: 'Delete', danger: true,
            });
            if (ok) DW.run(() => DW.api.library.remove(i.id), { success: 'Deleted' });
          },
        }, DW.icon('trash')) : null)))
        : h('p', { class: 'muted' }, 'No cursor files yet.'));
  }

  DW.views = DW.views || {};
  DW.views.cursors = { render };
})();
