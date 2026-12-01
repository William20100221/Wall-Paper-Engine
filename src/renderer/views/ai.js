/*
 * Driftwall - Windows personalization app
 * Copyright (c) 2026 William (William20100221). Licensed under the MIT License.
 *
 * views/ai.js - AI Studio: create wallpapers and cursors with your own API key.
 *
 * Steps on the page:
 *   1. Pick a provider (and paste your key once; it's stored encrypted).
 *   2. Pick a ready-made style template and say what you want.
 *   3. Optionally add a reference picture.
 *   4. Generate, then save it, set it as the wallpaper, or turn it into a cursor
 *      (or a whole matching cursor set).
 * Recent prompts are kept (last 20) so you can reuse them with one click.
 */
(function () {
  'use strict';
  const DW = window.DW;
  const { h } = DW;

  /** Little "cover art" for each template card, drawn with CSS gradients. */
  const ART = {
    'minimal-gradient': 'radial-gradient(circle at 75% 30%, #c4b5fd, transparent 55%), radial-gradient(circle at 20% 80%, #a5f3fc, transparent 50%), #f5f3ff',
    'landscape-photo': 'linear-gradient(170deg, transparent 55%, #3f6212 56%, #1a2e05), linear-gradient(200deg, transparent 50%, #65a30d 51%), linear-gradient(#fcd34d, #fb923c 60%)',
    'anime-sky': 'radial-gradient(ellipse at 30% 60%, #fff 0 18%, transparent 19%), radial-gradient(ellipse at 60% 45%, #fff 0 22%, transparent 23%), linear-gradient(#38bdf8, #bae6fd)',
    'cyber-city': 'linear-gradient(transparent 55%, #0f172a 55%), repeating-linear-gradient(90deg, #a21caf 0 10px, #0f172a 10px 24px), linear-gradient(#581c87, #0e7490)',
    space: 'radial-gradient(circle at 70% 40%, #f0abfc, transparent 30%), radial-gradient(circle at 30% 70%, #6366f1, transparent 40%), #020617',
    'low-poly': 'conic-gradient(from 45deg at 40% 70%, #a7f3d0, #6ee7b7, #fde68a, #a7f3d0)',
    watercolor: 'radial-gradient(circle at 30% 50%, #fbcfe8cc, transparent 40%), radial-gradient(circle at 65% 40%, #bfdbfecc, transparent 45%), radial-gradient(circle at 50% 80%, #fef08acc, transparent 40%), #fffdf7',
    'pixel-art': 'repeating-linear-gradient(0deg, #14532d 0 8px, #166534 8px 16px), linear-gradient(#f97316, #7c2d12)',
    'glass-arrow': 'radial-gradient(circle at 30% 30%, #ffffffcc, transparent 40%), linear-gradient(135deg, #c7d2fe, #a5b4fc)',
    neon: 'radial-gradient(circle at 50% 50%, #f0abfc, #a21caf 30%, #1e1b4b 65%)',
    pixel: 'repeating-conic-gradient(#facc15 0 25%, #ca8a04 0 50%) 0 0 / 16px 16px',
    cute: 'radial-gradient(circle at 50% 55%, #fbcfe8 0 30%, #fff 31% 38%, transparent 39%), #fdf2f8',
    fantasy: 'radial-gradient(circle at 50% 40%, #fde68a, #a855f7 45%, #312e81)',
    flat: 'linear-gradient(135deg, #22d3ee 0 50%, #0891b2 50%)',
  };

  const ui = {
    kind: 'wallpaper',
    templateId: { wallpaper: 'minimal-gradient', cursor: 'glass-arrow' },
    subject: { wallpaper: '', cursor: '' },
    paletteId: 'any',
    extra: '',
    reference: null, // { previewUrl, data: Uint8Array, mimeType, name }
    referenceMode: 'style',
    promptOverride: null,
    builtPrompt: '',
    generating: false,
    results: [], // this session's results: { id, dataUrl, prompt, kind }
    current: null,
    keyDraft: '',
  };

  function optsForPrompt() {
    return {
      kind: ui.kind,
      templateId: ui.templateId[ui.kind],
      subject: ui.subject[ui.kind],
      paletteId: ui.paletteId,
      extra: ui.extra,
      referenceMode: ui.reference ? ui.referenceMode : 'none',
    };
  }

  let promptTimer = null;
  function refreshPrompt(textarea) {
    clearTimeout(promptTimer);
    promptTimer = setTimeout(async () => {
      try {
        ui.builtPrompt = await DW.api.ai.buildPrompt(optsForPrompt());
        if (textarea && ui.promptOverride === null) textarea.value = ui.builtPrompt;
      } catch { /* ignore */ }
    }, 120);
  }

  /** Re-encodes any picture as PNG (max 1536 px) so every provider accepts it. */
  async function readReference(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = await DW.cursorTools.loadImage(url);
      const scale = Math.min(1, 1536 / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * scale);
      c.height = Math.round(img.naturalHeight * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      const blob = await new Promise((res) => c.toBlob(res, 'image/png'));
      const data = new Uint8Array(await blob.arrayBuffer());
      ui.reference = { previewUrl: c.toDataURL('image/jpeg', 0.7), data, mimeType: 'image/png', name: file.name };
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function generate(button) {
    ui.generating = true;
    DW.refresh();
    const res = await DW.run(() => DW.api.ai.generate({
      ...optsForPrompt(),
      prompt: ui.promptOverride || undefined,
      reference: ui.reference ? { data: ui.reference.data, mimeType: ui.reference.mimeType } : undefined,
    }), { button });
    ui.generating = false;
    if (res) {
      ui.current = { ...res, kind: ui.kind };
      ui.results.unshift(ui.current);
      ui.results = ui.results.slice(0, 6);
    }
    DW.refresh();
  }

  /** Puts a remembered prompt back into the form. */
  function reuse(entry, state) {
    ui.kind = entry.kind;
    const list = state.templates[entry.kind];
    if (list.some((t) => t.id === entry.templateId)) ui.templateId[entry.kind] = entry.templateId;
    ui.subject[entry.kind] = entry.subject || '';
    ui.promptOverride = entry.prompt || null;
    DW.refresh();
  }

  function historySection(state) {
    const all = (state.settings.ai.history || []).filter((x) => x.kind === ui.kind);
    if (!all.length) return null;
    const label = (x) => {
      const t = state.templates[x.kind].find((tt) => tt.id === x.templateId);
      const text = x.subject || (x.prompt ? x.prompt.slice(0, 40) : t ? t.defaultSubject : 'Prompt');
      return t ? `${t.name}: ${text}` : text;
    };
    return h('div', { class: 'card card-pad' },
      h('div', { class: 'row' }, h('h3', null, 'Recent prompts'), h('span', { class: 'spacer' }),
        h('button', { class: 'btn sm ghost', onclick: () => DW.run(() => DW.api.ai.clearHistory(), { success: 'Prompt history cleared' }) }, 'Clear')),
      h('div', { class: 'chips', style: { marginTop: '10px' } }, all.slice(0, 12).map((x) => h('button', {
        class: 'chip history-chip', title: x.prompt || label(x), onclick: () => reuse(x, state),
      }, DW.icon('clock'), h('span', null, label(x))))));
  }

  // ---- Matching cursor set ---------------------------------------------------------
  const SET_ROLES = ['Hand', 'IBeam', 'Wait'];

  /** Turns an AI picture into cursor pixels for one role and saves it. */
  async function cursorFromResult(dataUrl, role, name, prompt) {
    const T = DW.cursorTools;
    const info = DW.state.cursorRoles.find((r) => r.id === role) || { hotspot: 'top-left' };
    const canvas = await T.prepare(dataUrl, { removeBg: true, tolerance: 40, anchor: T.anchorFor(info.hotspot) });
    return DW.api.cursors.createFromPixels({
      name, role, images: T.toCursorImages(canvas), hotspot: T.defaultHotspot(canvas, info.hotspot), prompt,
    });
  }

  /**
   * Uses the current cursor as a style reference and asks the AI for the
   * other everyday pointers, then saves all of them as one cursor set.
   */
  function makeMatchingSet(r, state) {
    const base = nameFor(state);
    const rows = ['Arrow', ...SET_ROLES].map((role) => {
      const info = state.cursorRoles.find((x) => x.id === role);
      const status = h('span', { class: 'subtle' }, role === 'Arrow' ? 'Using your result' : 'Waiting');
      const slot = h('div', { class: 'cursor-tile' }, h('span', { class: 'none' }, '...'));
      return { role, status, slot, el: h('div', { class: 'role-row' }, slot, h('div', { class: 'grow' }, h('div', { class: 'title' }, info ? info.label : role), status)) };
    });
    let cancelled = false;
    let savedSet = null;
    const applyBtn = h('button', { class: 'btn primary', disabled: true, onclick: (e) => savedSet && DW.run(() => DW.api.cursors.applySet(savedSet.id), { button: e.currentTarget, success: 'Cursors changed' }).then(() => m.close()) }, DW.icon('check'), 'Use this set');
    const m = DW.modal({
      title: 'Make a matching cursor set',
      description: `Driftwall asks the AI for ${SET_ROLES.length} more pointers in the same style (link hand, text beam and busy). That is ${SET_ROLES.length} more images on your AI account.`,
      body: h('div', { class: 'stack', style: { gap: '8px' } }, rows.map((x) => x.el)),
      footer: (close) => [h('button', { class: 'btn ghost', onclick: () => { cancelled = true; close(); } }, 'Close'), applyBtn],
    });

    (async () => {
      const roles = {};
      const ref = { data: DW.cursorTools.dataUrlToBytes(r.dataUrl), mimeType: (/^data:([^;]+)/.exec(r.dataUrl) || [])[1] || 'image/png' };
      for (const row of rows) {
        if (cancelled) return;
        try {
          let dataUrl = r.dataUrl;
          let prompt = r.prompt;
          if (row.role !== 'Arrow') {
            row.status.textContent = 'Creating...';
            row.slot.replaceChildren(h('span', { class: 'spinner', style: { color: 'var(--accent)' } }));
            const res = await DW.api.ai.generate({
              kind: 'cursor', templateId: ui.templateId.cursor, paletteId: ui.paletteId, extra: ui.extra,
              role: row.role, referenceMode: 'style', reference: ref, skipHistory: true,
            });
            dataUrl = res.dataUrl;
            prompt = res.prompt;
          }
          const info = DW.state.cursorRoles.find((x) => x.id === row.role);
          const item = await cursorFromResult(dataUrl, row.role, `${base} - ${info ? info.label : row.role}`, prompt);
          roles[row.role] = item.id;
          row.slot.replaceChildren(h('img', { src: item.url, alt: '' }));
          row.status.textContent = 'Done';
        } catch (err) {
          row.status.textContent = `Skipped: ${err.message}`;
          row.slot.replaceChildren(h('span', { class: 'none' }, '!'));
        }
      }
      if (!Object.keys(roles).length) return;
      savedSet = await DW.run(() => DW.api.cursors.saveSet({ name: `${base} (AI set)`, roles }), { success: 'Cursor set saved to your library' });
      applyBtn.disabled = !savedSet;
    })();
  }

  // ---- Sections -------------------------------------------------------------------
  function providerSection(state) {
    const s = state.settings.ai;
    const provider = state.providers.find((p) => p.id === s.provider) || state.providers[0];
    const key = state.secrets[provider.id];
    const keyBox = key
      ? h('div', { class: 'key-status' }, DW.icon('key'), h('span', null, `Key saved ${key.hint}`),
        h('span', { class: 'spacer' }), h('a', { onclick: () => DW.go('settings') }, 'Manage'))
      : h('div', { class: 'stack', style: { gap: '8px' } },
        h('div', { class: 'row' },
          h('input', {
            class: 'input', type: 'password', placeholder: `Paste your ${provider.name} API key`, value: ui.keyDraft, autocomplete: 'off', spellcheck: false,
            'aria-label': `${provider.name} API key`, oninput: (e) => { ui.keyDraft = e.target.value; },
          }),
          h('button', {
            class: 'btn primary', onclick: (e) => DW.run(async () => {
              if (!ui.keyDraft.trim()) throw new Error('Paste your API key into the box first.');
              await DW.api.ai.setKey(provider.id, ui.keyDraft);
              ui.keyDraft = '';
            }, { button: e.currentTarget, success: 'Key saved on this PC' }),
          }, 'Save')),
        h('p', { class: 'subtle' }, 'Your key is encrypted and stays on this PC. It is only sent to ', provider.name, '. ',
          provider.keyUrl ? h('a', { onclick: () => DW.api.openExternal(provider.keyUrl) }, 'Get a key ', DW.icon('external', 'inline')) : null,
          provider.id === 'compatible' ? h('a', { onclick: () => DW.go('settings') }, 'Set the service URL in Settings') : null));

    return h('div', { class: 'card card-pad' },
      h('div', { class: 'step' }, h('span', { class: 'step-num' }, '1'), h('h3', null, 'AI service')),
      h('div', { class: 'stack', style: { gap: '12px' } },
        h('div', { class: 'chips' }, state.providers.map((p) => h('button', {
          class: `chip ${p.id === provider.id ? 'selected' : ''}`,
          onclick: () => DW.run(() => DW.api.settings.update('ai', { provider: p.id })),
        }, p.name, state.secrets[p.id] ? DW.icon('check') : null))),
        keyBox));
  }

  function templateSection(state) {
    const list = state.templates[ui.kind];
    const selected = list.find((t) => t.id === ui.templateId[ui.kind]) || list[0];
    const subject = h('input', {
      class: 'input', placeholder: selected.defaultSubject, value: ui.subject[ui.kind], 'aria-label': 'What should it show?',
      oninput: (e) => { ui.subject[ui.kind] = e.target.value; refreshPrompt(promptArea); },
    });
    const extra = h('textarea', {
      class: 'textarea', rows: 2, placeholder: 'Optional extra details, e.g. "cherry blossoms, soft morning light"', value: ui.extra, 'aria-label': 'Extra details',
      oninput: (e) => { ui.extra = e.target.value; refreshPrompt(promptArea); },
    });
    const promptArea = h('textarea', {
      class: 'textarea', rows: 5, value: ui.promptOverride ?? ui.builtPrompt, 'aria-label': 'Full prompt',
      oninput: (e) => { ui.promptOverride = e.target.value; },
    });
    refreshPrompt(promptArea);

    return h('div', { class: 'card card-pad' },
      h('div', { class: 'step' }, h('span', { class: 'step-num' }, '2'), h('h3', null, 'Pick a style and describe it')),
      h('div', { class: 'stack' },
        h('div', { class: 'template-grid' }, list.map((t) => h('button', {
          class: `template ${t.id === selected.id ? 'selected' : ''}`, title: t.description,
          onclick: () => { ui.templateId[ui.kind] = t.id; ui.promptOverride = null; DW.refresh(); },
        }, h('div', { class: 'template-art', style: { background: ART[t.id] || DW.gradientFor(t.id) } }),
        h('div', { class: 'template-text' }, h('b', null, t.name), h('span', null, t.description))))),
        h('div', { class: 'field' }, h('label', null, ui.kind === 'cursor' ? 'What should the cursor be?' : 'What should it show?'), subject),
        h('div', { class: 'field' }, h('label', null, 'Colours'),
          h('div', { class: 'chips' }, state.palettes.map((p) => h('button', {
            class: `chip ${p.id === ui.paletteId ? 'selected' : ''}`,
            onclick: () => { ui.paletteId = p.id; ui.promptOverride = null; DW.refresh(); },
          }, p.swatch ? h('span', { class: 'swatch' }, p.swatch.map((c) => h('i', { style: { background: c } }))) : null, p.name)))),
        h('div', { class: 'field' }, h('label', null, 'Extra details'), extra),
        h('details', { class: 'prompt-details', open: ui.promptOverride !== null },
          h('summary', null, DW.icon('chevron'), 'See or edit the full prompt'),
          h('div', { class: 'stack', style: { marginTop: '10px', gap: '8px' } }, promptArea,
            h('div', { class: 'row' },
              h('span', { class: 'subtle' }, 'Driftwall adds rules for a good result (no text or watermarks, the right shape and background).'),
              h('span', { class: 'spacer' }),
              h('button', { class: 'btn sm ghost', onclick: () => { ui.promptOverride = null; promptArea.value = ui.builtPrompt; } }, DW.icon('undo'), 'Reset'))))));
  }

  function referenceSection() {
    const input = h('input', { type: 'file', accept: 'image/*', style: { display: 'none' },
      onchange: async (e) => { const f = e.target.files[0]; if (f) { await DW.run(() => readReference(f)); ui.promptOverride = null; DW.refresh(); } } });
    const body = ui.reference
      ? h('div', { class: 'stack', style: { gap: '12px' } },
        h('div', { class: 'ref-preview' }, h('img', { src: ui.reference.previewUrl, alt: '' }),
          h('div', { style: { flex: 1, minWidth: 0 } }, h('b', null, ui.reference.name), h('div', { class: 'subtle' }, 'Will be sent with your prompt')),
          h('button', { class: 'btn ghost icon sm', title: 'Remove picture', onclick: () => { ui.reference = null; ui.promptOverride = null; DW.refresh(); } }, DW.icon('x'))),
        h('div', { class: 'field' }, h('label', null, 'How should the AI use it?'),
          DW.segmented([
            { value: 'style', label: 'Copy its style' },
            { value: 'subject', label: 'Use its subject' },
            { value: 'edit', label: 'Edit this picture' },
          ], ui.referenceMode, (v) => { ui.referenceMode = v; ui.promptOverride = null; DW.refresh(); })))
      : h('div', {
        class: 'dropzone', onclick: () => input.click(),
        ondragover: (e) => { e.preventDefault(); e.currentTarget.classList.add('over'); },
        ondragleave: (e) => { e.currentTarget.classList.remove('over'); },
        ondrop: async (e) => {
          e.preventDefault();
          const f = e.dataTransfer.files[0];
          if (f) { await DW.run(() => readReference(f)); ui.promptOverride = null; DW.refresh(); }
        },
      }, DW.icon('upload'), h('b', null, 'Add a reference picture'), h('span', { class: 'subtle' }, 'Optional. A photo, a sketch, or a style you like.'));

    return h('div', { class: 'card card-pad' }, input,
      h('div', { class: 'step' }, h('span', { class: 'step-num' }, '3'), h('h3', null, 'Reference picture'), h('span', { class: 'badge' }, 'Optional')),
      body);
  }

  function resultSection(state) {
    const r = ui.current && ui.current.kind === ui.kind ? ui.current : null;
    const frame = h('div', { class: `result-frame ${ui.kind}` },
      ui.generating
        ? h('div', { class: 'shimmer', style: { position: 'absolute', inset: 0, display: 'grid', placeItems: 'center' } },
          h('div', { class: 'result-empty' }, h('span', { class: 'spinner', style: { color: 'var(--accent)' } }), h('b', null, 'Creating...'), h('span', { class: 'subtle' }, 'This usually takes 10 to 60 seconds.')))
        : r ? h('img', { src: r.dataUrl, alt: 'AI result' })
          : h('div', { class: 'result-empty' }, DW.icon('sparkles'), h('b', null, 'Your creation appears here'), h('span', { class: 'subtle' }, 'Pick a style, then press Generate.')));

    const provider = state.providers.find((p) => p.id === state.settings.ai.provider);
    const hasKey = Boolean(state.secrets[state.settings.ai.provider]);
    const genBtn = h('button', {
      class: 'btn primary lg', style: { width: '100%' }, disabled: ui.generating || !hasKey,
      onclick: (e) => generate(e.currentTarget),
    }, DW.icon('sparkles'), r ? 'Generate again' : 'Generate');

    let actions = null;
    if (r && !ui.generating) {
      actions = ui.kind === 'wallpaper'
        ? h('div', { class: 'row' },
          h('button', { class: 'btn tonal', style: { flex: 1 }, onclick: (e) => DW.run(() => DW.api.ai.saveWallpaper({ id: r.id, name: nameFor(state), apply: true }), { button: e.currentTarget, success: 'Saved and set as your wallpaper' }) }, DW.icon('check'), 'Set as wallpaper'),
          h('button', { class: 'btn', onclick: (e) => DW.run(() => DW.api.ai.saveWallpaper({ id: r.id, name: nameFor(state), apply: false }), { button: e.currentTarget, success: 'Saved to your library' }) }, DW.icon('download'), 'Save'))
        : h('div', { class: 'stack', style: { gap: '8px' } },
          h('button', { class: 'btn tonal', onclick: () => DW.openCursorMaker({ src: r.dataUrl, prompt: r.prompt, name: nameFor(state) }) }, DW.icon('wand'), 'Turn into cursor'),
          h('button', { class: 'btn', title: 'Uses this cursor as a style reference for the link, text and busy pointers', onclick: () => makeMatchingSet(r, state) }, DW.icon('layers'), 'Make a matching set'));
    }

    return h('div', { class: 'stack', style: { position: 'sticky', top: '0' } },
      h('div', { class: 'card card-pad stack' },
        h('div', { class: 'row' }, h('h3', null, 'Result'), h('span', { class: 'spacer' }), provider ? h('span', { class: 'badge' }, provider.name) : null),
        frame,
        genBtn,
        !hasKey ? h('p', { class: 'subtle' }, 'Add your API key in step 1 to start.') : null,
        actions,
        ui.results.length > 1 ? h('div', null, h('div', { class: 'label', style: { marginBottom: '6px' } }, 'This session'),
          h('div', { class: 'history' }, ui.results.map((x) => h('button', {
            title: 'Show this result', onclick: () => { ui.current = x; ui.kind = x.kind; DW.refresh(); },
          }, h('img', { src: x.dataUrl, alt: '' }))))) : null),
      h('p', { class: 'subtle' }, 'AI services charge per image on your own account. Check their pricing and content rules.'));
  }

  function nameFor(state) {
    const t = state.templates[ui.kind].find((x) => x.id === ui.templateId[ui.kind]);
    const subj = ui.subject[ui.kind].trim();
    return subj ? subj[0].toUpperCase() + subj.slice(1) : t ? t.name : 'AI creation';
  }

  function render(state) {
    if (DW.pageParams && DW.pageParams.kind) { ui.kind = DW.pageParams.kind; DW.pageParams = null; }
    return h('div', null,
      h('div', { class: 'page-head' },
        h('div', null, h('h1', null, 'AI Studio'), h('p', null, 'Describe it, pick a style, and let AI paint your wallpaper or cursor.')),
        DW.segmented([{ value: 'wallpaper', label: 'Wallpaper', icon: 'image' }, { value: 'cursor', label: 'Cursor', icon: 'cursor' }],
          ui.kind, (v) => { ui.kind = v; ui.promptOverride = null; DW.refresh(); })),
      h('div', { class: 'split' },
        h('div', { class: 'stack' }, providerSection(state), historySection(state), templateSection(state), referenceSection()),
        resultSection(state)));
  }

  DW.views = DW.views || {};
  DW.views.ai = { render };
})();
