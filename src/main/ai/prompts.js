/*
 * Driftwall - Windows personalization app
 * Copyright (c) 2026 William (William20100221). Licensed under the MIT License.
 *
 * prompts.js - ready-made prompt templates for the AI studio.
 *
 * Image models do much better with specific, structured prompts. Each
 * template below describes a look; the user only types a short subject
 * ("a fox", "Tokyo at night") and optionally picks a colour palette. We then
 * add the technical rules a wallpaper or a cursor needs (aspect ratio, no
 * text, transparent background, where the pointer tip goes...).
 */
'use strict';

const WALLPAPER_TEMPLATES = [
  {
    id: 'minimal-gradient',
    name: 'Minimal gradient',
    description: 'Soft colour fields with gentle grain. Calm and icon-friendly.',
    defaultSubject: 'flowing abstract shapes',
    prompt: 'A minimalist abstract desktop wallpaper of {subject}, smooth mesh gradients, soft light, subtle film grain, lots of negative space, elegant and calm',
  },
  {
    id: 'landscape-photo',
    name: 'Scenic photo',
    description: 'Photorealistic landscape, golden-hour light.',
    defaultSubject: 'misty mountains above a quiet lake',
    prompt: 'A breathtaking photorealistic landscape photograph of {subject}, golden hour light, atmospheric depth, shot on a full-frame camera with a wide lens, high dynamic range, crisp detail',
  },
  {
    id: 'anime-sky',
    name: 'Anime scenery',
    description: 'Hand-painted anime background art style.',
    defaultSubject: 'a hilltop town under a sky full of clouds',
    prompt: 'A hand-painted anime background illustration of {subject}, vibrant sky with towering cumulus clouds, warm sunlight, detailed scenery, cel-shaded painterly style, no characters in the foreground',
  },
  {
    id: 'cyber-city',
    name: 'Neon city',
    description: 'Rainy futuristic skyline with neon glow.',
    defaultSubject: 'a futuristic city skyline at night',
    prompt: 'A cinematic cyberpunk scene of {subject}, rain-soaked streets, neon reflections, volumetric fog, moody purple and teal lighting, ultra detailed, wide establishing shot',
  },
  {
    id: 'space',
    name: 'Deep space',
    description: 'Nebulae, planets and stars.',
    defaultSubject: 'a glowing nebula with a ringed planet',
    prompt: 'A stunning deep-space artwork of {subject}, colourful nebula clouds, scattered stars, soft cosmic glow, sense of scale, astrophotography inspired, high detail',
  },
  {
    id: 'low-poly',
    name: 'Low-poly 3D',
    description: 'Clean geometric 3D render.',
    defaultSubject: 'rolling hills with tiny trees',
    prompt: 'A clean low-poly 3D render of {subject}, soft studio lighting, pastel tones, gentle ambient occlusion, isometric-leaning composition, smooth and tidy',
  },
  {
    id: 'watercolor',
    name: 'Watercolour',
    description: 'Loose, airy watercolour painting.',
    defaultSubject: 'a field of wildflowers',
    prompt: 'A delicate watercolour painting of {subject}, loose brush strokes, soft bleeding pigments, textured cold-press paper, airy and light',
  },
  {
    id: 'pixel-art',
    name: 'Pixel art',
    description: 'Retro 16-bit game scene.',
    defaultSubject: 'a cozy forest cabin at dusk',
    prompt: 'A detailed 16-bit pixel art scene of {subject}, limited colour palette, crisp pixels, parallax-style layered background, retro video game aesthetic',
  },
];

const CURSOR_TEMPLATES = [
  {
    id: 'glass-arrow',
    name: 'Glass arrow',
    description: 'A sleek frosted-glass pointer.',
    defaultSubject: 'a classic arrow pointer',
    prompt: 'A sleek frosted glass {subject} with a soft inner glow and a crisp thin outline',
  },
  {
    id: 'neon',
    name: 'Neon glow',
    description: 'Bright neon tube pointer.',
    defaultSubject: 'an arrow pointer',
    prompt: 'A glowing neon-tube style {subject}, bright saturated light, dark outline so it reads on light backgrounds',
  },
  {
    id: 'pixel',
    name: 'Retro pixel',
    description: 'Chunky pixel-art pointer.',
    defaultSubject: 'a sword pointing up-left',
    prompt: 'A chunky retro pixel-art {subject}, 1-pixel black outline, limited palette, crisp hard pixels',
  },
  {
    id: 'cute',
    name: 'Cute sticker',
    description: 'Rounded kawaii sticker style.',
    defaultSubject: 'a cat paw',
    prompt: 'A cute rounded kawaii sticker style {subject}, thick white border, soft pastel colours, simple shading',
  },
  {
    id: 'fantasy',
    name: 'Fantasy item',
    description: 'Game-style magical object.',
    defaultSubject: 'a magic wand with a star tip',
    prompt: 'A detailed fantasy game icon of {subject}, polished metal and gem details, subtle magical sparkle, bold readable silhouette',
  },
  {
    id: 'flat',
    name: 'Flat & clean',
    description: 'Modern flat design pointer.',
    defaultSubject: 'an arrow pointer',
    prompt: 'A modern flat design {subject}, solid colours, clean geometric shape, 2px dark outline, no gradients',
  },
];

const PALETTES = [
  { id: 'any', name: 'Any colours', words: '' },
  { id: 'sunset', name: 'Sunset', words: 'warm sunset colour palette of orange, coral and violet', swatch: ['#ff8a5b', '#ff5e8a', '#7b5cff'] },
  { id: 'ocean', name: 'Ocean', words: 'cool ocean colour palette of teal, cyan and deep blue', swatch: ['#0fb9b1', '#38bdf8', '#1e3a8a'] },
  { id: 'forest', name: 'Forest', words: 'natural colour palette of moss green, sage and warm brown', swatch: ['#3f7d4e', '#a3b18a', '#7f5539'] },
  { id: 'mono', name: 'Monochrome', words: 'elegant monochrome black, white and grey palette', swatch: ['#111111', '#8a8a8a', '#f5f5f5'] },
  { id: 'pastel', name: 'Pastel', words: 'soft pastel palette of lavender, mint and peach', swatch: ['#c4b5fd', '#a7f3d0', '#fed7aa'] },
  { id: 'neon', name: 'Neon', words: 'electric neon palette of magenta, cyan and lime', swatch: ['#ff2bd6', '#22d3ee', '#a3e635'] },
];

/** Rules added to every wallpaper prompt. */
const WALLPAPER_RULES = [
  'Wide 16:9 landscape composition designed as a computer desktop wallpaper.',
  'Keep the left third of the image visually quiet so desktop icons stay readable.',
  'No text, no letters, no watermark, no logos, no borders, no UI elements.',
];

/** Rules added to every cursor prompt. */
const CURSOR_RULES = [
  'A single isolated mouse cursor icon, centred, filling most of the square canvas.',
  'Fully transparent background (or a flat pure white background if transparency is not possible).',
  'The tip or active point of the cursor points to the TOP-LEFT corner, at the very top-left edge of the shape.',
  'Bold, simple silhouette with a clear dark outline so it stays readable at 32x32 pixels on both light and dark backgrounds.',
  'No text, no shadow on the ground, no extra objects.',
];
const TIP_RULE = CURSOR_RULES[2];

/**
 * What each pointer should look like, used when the AI makes a matching set.
 * `centred` pointers click in their middle (text beam, busy spinner...).
 */
const CURSOR_ROLES = {
  Arrow: { subject: 'a classic arrow pointer' },
  Hand: { subject: 'a pointing hand cursor with the index finger pointing straight up', tip: 'The tip of the index finger is the active point, at the very top of the shape.' },
  IBeam: { subject: 'a text-select I-beam cursor (a tall thin capital I shape)', centred: true },
  Wait: { subject: 'a round busy / loading spinner cursor', centred: true },
  AppStarting: { subject: 'an arrow pointer with a small loading spinner next to it' },
  Help: { subject: 'an arrow pointer with a small question mark next to it' },
  No: { subject: 'an "unavailable" cursor: a circle with a diagonal line through it', centred: true },
  Crosshair: { subject: 'a thin precision crosshair cursor', centred: true },
  SizeAll: { subject: 'a move cursor with four arrows pointing up, down, left and right', centred: true },
};

/**
 * Builds the final prompt we send to the AI.
 * @param {object} p
 * @param {'wallpaper'|'cursor'} p.kind
 * @param {string} p.templateId
 * @param {string} [p.subject] what to draw (falls back to the template default)
 * @param {string} [p.paletteId]
 * @param {string} [p.extra] any extra words the user typed
 * @param {'none'|'style'|'subject'|'edit'} [p.referenceMode] how to use an uploaded image
 * @param {string} [p.role] for cursors: which pointer (Arrow, Hand, IBeam...)
 * @returns {string}
 */
function buildPrompt({ kind, templateId, subject, paletteId, extra, referenceMode = 'none', role }) {
  const list = kind === 'cursor' ? CURSOR_TEMPLATES : WALLPAPER_TEMPLATES;
  const template = list.find((t) => t.id === templateId) || list[0];
  const roleInfo = kind === 'cursor' && role ? CURSOR_ROLES[role] : null;
  const cleanSubject = String(subject || '').trim() || (roleInfo ? roleInfo.subject : template.defaultSubject);
  // A function keeps "$&" or "$1" in what the user typed from being treated as special.
  const parts = [template.prompt.replace('{subject}', () => cleanSubject) + '.'];

  const palette = PALETTES.find((p) => p.id === paletteId);
  if (palette && palette.words) parts.push(`Use a ${palette.words}.`);
  if (extra && extra.trim()) parts.push(extra.trim().replace(/\.?$/, '.'));

  if (referenceMode === 'style') parts.push('Match the art style, colours and mood of the attached reference image, but create a new original composition.');
  if (referenceMode === 'subject') parts.push('Use the main subject of the attached reference image as the subject, redrawn in the style described above.');
  if (referenceMode === 'edit') parts.push('Edit the attached image: keep its overall composition and transform it into the style described above.');

  if (kind === 'cursor') {
    // Pointers like the text beam click in their middle, so no "tip" rule.
    let rules = CURSOR_RULES;
    if (roleInfo && roleInfo.centred) rules = CURSOR_RULES.map((r) => (r === TIP_RULE ? 'The shape is perfectly centred in the canvas; its centre is the active point.' : r));
    else if (roleInfo && roleInfo.tip) rules = CURSOR_RULES.map((r) => (r === TIP_RULE ? roleInfo.tip : r));
    parts.push(...rules);
  } else {
    parts.push(...WALLPAPER_RULES);
  }
  return parts.join(' ');
}

module.exports = { WALLPAPER_TEMPLATES, CURSOR_TEMPLATES, CURSOR_ROLES, PALETTES, WALLPAPER_RULES, CURSOR_RULES, buildPrompt };
