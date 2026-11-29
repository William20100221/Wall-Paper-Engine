// Driftwall - Copyright (c) 2026 William (William20100221). MIT License.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { buildPrompt, WALLPAPER_TEMPLATES, CURSOR_TEMPLATES } = require('../src/main/ai/prompts');
const { generateImage } = require('../src/main/ai/providers');

const PNG = Buffer.from('89504e470d0a1a0a', 'hex');

function fakeFetch(handler) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init });
    const { status = 200, body } = await handler(url, init);
    return {
      ok: status < 400, status,
      json: async () => body,
      arrayBuffer: async () => PNG,
      headers: { get: () => 'image/png' },
    };
  };
  fn.calls = calls;
  return fn;
}

test('prompts: templates fill in the subject and add the rules', () => {
  const p = buildPrompt({ kind: 'wallpaper', templateId: 'anime-sky', subject: 'a lighthouse', paletteId: 'ocean' });
  assert.match(p, /a lighthouse/);
  assert.match(p, /ocean colour palette/);
  assert.match(p, /No text/);
  assert.match(p, /16:9/);
  const c = buildPrompt({ kind: 'cursor', templateId: 'pixel', subject: '', referenceMode: 'style' });
  assert.match(c, /sword/); // default subject
  assert.match(c, /TOP-LEFT/);
  assert.match(c, /reference image/);
  assert.ok(WALLPAPER_TEMPLATES.length >= 6 && CURSOR_TEMPLATES.length >= 5);
  for (const t of [...WALLPAPER_TEMPLATES, ...CURSOR_TEMPLATES]) assert.ok(t.prompt.includes('{subject}'), t.id);
});

test('openai: text-to-image request', async () => {
  const f = fakeFetch(() => ({ body: { data: [{ b64_json: PNG.toString('base64') }] } }));
  const out = await generateImage({ provider: 'openai', apiKey: 'sk-x', model: 'gpt-image-1', prompt: 'hi', kind: 'cursor', fetchImpl: f });
  assert.deepEqual(out.data, PNG);
  assert.equal(f.calls[0].url, 'https://api.openai.com/v1/images/generations');
  const body = JSON.parse(f.calls[0].init.body);
  assert.equal(body.background, 'transparent');
  assert.equal(body.size, '1024x1024');
  assert.equal(f.calls[0].init.headers.Authorization, 'Bearer sk-x');
});

test('openai: with a reference image uses the edits endpoint', async () => {
  const f = fakeFetch(() => ({ body: { data: [{ b64_json: PNG.toString('base64') }] } }));
  await generateImage({ provider: 'openai', apiKey: 'k', model: 'gpt-image-1', prompt: 'hi', kind: 'wallpaper', reference: { data: PNG, mimeType: 'image/png' }, fetchImpl: f });
  assert.equal(f.calls[0].url, 'https://api.openai.com/v1/images/edits');
  const form = f.calls[0].init.body;
  assert.equal(form.get('size'), '1536x1024');
  assert.ok(form.get('image'));
});

test('openai: friendly error for a bad key', async () => {
  const f = fakeFetch(() => ({ status: 401, body: { error: { message: 'Incorrect API key' } } }));
  await assert.rejects(generateImage({ provider: 'openai', apiKey: 'k', model: 'gpt-image-1', prompt: 'x', kind: 'wallpaper', fetchImpl: f }), /rejected the API key/);
});

test('gemini: request shape and response parsing', async () => {
  const f = fakeFetch(() => ({ body: { candidates: [{ content: { parts: [{ text: 'here' }, { inlineData: { mimeType: 'image/png', data: PNG.toString('base64') } }] } }] } }));
  const out = await generateImage({ provider: 'gemini', apiKey: 'g', model: 'gemini-2.5-flash-image', prompt: 'p', kind: 'wallpaper', reference: { data: PNG, mimeType: 'image/png' }, fetchImpl: f });
  assert.deepEqual(out.data, PNG);
  assert.match(f.calls[0].url, /models\/gemini-2\.5-flash-image:generateContent$/);
  assert.equal(f.calls[0].init.headers['x-goog-api-key'], 'g');
  const body = JSON.parse(f.calls[0].init.body);
  assert.equal(body.contents[0].parts[1].inline_data.mime_type, 'image/png');
  assert.equal(body.generationConfig.imageConfig.aspectRatio, '16:9');
});

test('gemini: blocked prompt gives a clear message', async () => {
  const f = fakeFetch(() => ({ body: { promptFeedback: { blockReason: 'SAFETY' } } }));
  await assert.rejects(generateImage({ provider: 'gemini', apiKey: 'g', model: 'm', prompt: 'p', kind: 'wallpaper', fetchImpl: f }), /declined/);
});

test('compatible: needs a base URL and uses it', async () => {
  const f = fakeFetch(() => ({ body: { data: [{ url: 'https://cdn.example/img.png' }] } }));
  await assert.rejects(generateImage({ provider: 'compatible', apiKey: 'k', model: 'm', prompt: 'p', kind: 'wallpaper', fetchImpl: f }), /base URL/);
  const out = await generateImage({ provider: 'compatible', apiKey: 'k', model: 'm', prompt: 'p', kind: 'wallpaper', baseUrl: 'https://ai.example/v1/', fetchImpl: f });
  assert.equal(f.calls[0].url, 'https://ai.example/v1/images/generations');
  assert.equal(f.calls[1].url, 'https://cdn.example/img.png');
  assert.deepEqual(out.data, PNG);
});

test('missing key is reported before any request', async () => {
  const f = fakeFetch(() => ({ body: {} }));
  await assert.rejects(generateImage({ provider: 'openai', apiKey: '', model: 'm', prompt: 'p', kind: 'wallpaper', fetchImpl: f }), /API key/);
  assert.equal(f.calls.length, 0);
});

test('openai: DALL·E 3 with a reference picture gets a clear message, not a 400', async () => {
  const fetchImpl = fakeFetch(() => ({ status: 400, body: { error: { message: 'Invalid model' } } }));
  await assert.rejects(
    generateImage({ provider: 'openai', apiKey: 'sk-x', model: 'dall-e-3', prompt: 'a fox', kind: 'wallpaper', reference: { data: PNG, mimeType: 'image/png' }, fetchImpl }),
    /DALL·E 3 can’t use a reference picture/,
  );
  assert.equal(fetchImpl.calls.length, 0, 'nothing is sent');
});
