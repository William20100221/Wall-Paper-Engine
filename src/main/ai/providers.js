/*
 * Driftwall - Windows personalization app
 * Copyright (c) 2026 William (William20100221). Licensed under the MIT License.
 *
 * providers.js - talks to AI image services using the user's own API key.
 *
 * Supported:
 *  - OpenAI Images API (gpt-image-1 and newer; also dall-e-3 without a reference image)
 *  - Google Gemini image models (e.g. gemini-2.5-flash-image)
 *  - Any "OpenAI-compatible" image endpoint, given its base URL
 *
 * Requests are made from the main process (not the window) so the key never
 * touches web content. Nothing is sent anywhere except the provider you chose.
 */
'use strict';

const REQUEST_TIMEOUT_MS = 3 * 60 * 1000;

const PROVIDERS = [
  {
    id: 'openai',
    name: 'OpenAI',
    keyUrl: 'https://platform.openai.com/api-keys',
    keyHint: 'Starts with sk-',
    models: ['gpt-image-1', 'gpt-image-1-mini', 'dall-e-3'],
  },
  {
    id: 'gemini',
    name: 'Google Gemini',
    keyUrl: 'https://aistudio.google.com/app/apikey',
    keyHint: 'From Google AI Studio',
    models: ['gemini-2.5-flash-image'],
  },
  {
    id: 'compatible',
    name: 'OpenAI-compatible',
    keyUrl: '',
    keyHint: 'Any service with an OpenAI-style /images API',
    models: [],
  },
];

class AiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

/** Turns HTTP errors into messages a non-technical person can act on. */
function friendlyError(status, providerMessage, providerName) {
  const detail = providerMessage ? ` (${providerName} said: ${providerMessage})` : '';
  if (status === 401 || status === 403) return `${providerName} rejected the API key. Check it in Settings > AI keys.${detail}`;
  if (status === 429) return `${providerName} says you hit a rate limit or ran out of credit. Wait a minute or check your billing.${detail}`;
  if (status === 400) return `${providerName} could not make that image.${detail || ' Try rewording the prompt.'}`;
  if (status >= 500) return `${providerName} is having trouble right now. Please try again shortly.${detail}`;
  return `${providerName} returned an error (${status}).${detail}`;
}

/**
 * The real type of an image from its first bytes. Services don't always say
 * (or say it right), and a JPEG saved as ".png" confuses some programs.
 */
function sniffImageType(buf, fallback = 'image/png') {
  if (!buf || buf.length < 12) return fallback;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  if (buf.toString('ascii', 0, 4) === 'GIF8') return 'image/gif';
  return fallback;
}

/** Wraps image bytes in the result shape, with the type taken from the bytes. */
function imageResult(data, mimeType, revisedPrompt) {
  const out = { data, mimeType: sniffImageType(data, mimeType || 'image/png') };
  if (revisedPrompt) out.revisedPrompt = revisedPrompt;
  return out;
}

async function readError(res) {
  try {
    const body = await res.json();
    return body?.error?.message || body?.message || '';
  } catch {
    return '';
  }
}

async function withTimeout(fetchImpl, url, init) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetchImpl(url, { ...init, signal: ctrl.signal });
  } catch (err) {
    if (err.name === 'AbortError') throw new AiError('The AI took too long to answer. Please try again.');
    throw new AiError(`Could not reach the AI service. Check your internet connection. (${err.message})`);
  } finally {
    clearTimeout(t);
  }
}

/**
 * OpenAI and OpenAI-compatible services.
 * Without a reference image we call /images/generations; with one we call
 * /images/edits, which accepts the image as an input.
 */
async function generateOpenAI({ apiKey, baseUrl, model, prompt, kind, reference, quality, providerName, fetchImpl }) {
  const root = (baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const isGptImage = /^gpt-image/i.test(model);
  const size = kind === 'cursor' ? '1024x1024' : isGptImage ? '1536x1024' : '1792x1024';
  const headers = { Authorization: `Bearer ${apiKey}` };
  let res;

  if (reference && /^dall-e/i.test(model)) {
    throw new AiError(`${model} can't use a reference picture. Remove the picture, or choose gpt-image-1 in Settings > AI keys.`);
  }

  if (reference) {
    // The edits endpoint (the only one that takes a picture) doesn't accept DALL·E 3.
    if (/^dall-e-3/i.test(model)) {
      throw new AiError('DALL·E 3 can’t use a reference picture. Pick gpt-image-1 (or gpt-image-1-mini) in Settings > AI keys, or remove the picture.');
    }
    const form = new FormData();
    form.append('model', model);
    form.append('prompt', prompt);
    form.append('size', size);
    if (isGptImage) {
      form.append('quality', quality || 'medium');
      if (kind === 'cursor') form.append('background', 'transparent');
    }
    const ext = reference.mimeType === 'image/jpeg' ? 'jpg' : reference.mimeType === 'image/webp' ? 'webp' : 'png';
    form.append('image', new Blob([reference.data], { type: reference.mimeType }), `reference.${ext}`);
    res = await withTimeout(fetchImpl, `${root}/images/edits`, { method: 'POST', headers, body: form });
  } else {
    const body = { model, prompt, n: 1, size };
    if (isGptImage) {
      body.quality = quality || 'medium';
      body.output_format = 'png';
      if (kind === 'cursor') body.background = 'transparent';
    } else {
      body.response_format = 'b64_json';
    }
    res = await withTimeout(fetchImpl, `${root}/images/generations`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }

  if (!res.ok) throw new AiError(friendlyError(res.status, await readError(res), providerName), res.status);
  const json = await res.json();
  const first = json?.data?.[0];
  if (first?.b64_json) return imageResult(Buffer.from(first.b64_json, 'base64'), 'image/png', first.revised_prompt);
  if (first?.url) {
    const img = await withTimeout(fetchImpl, first.url, {});
    if (!img.ok) throw new AiError('The image was made but could not be downloaded.');
    return imageResult(Buffer.from(await img.arrayBuffer()), img.headers.get('content-type'));
  }
  throw new AiError(`${providerName} did not send back an image.`);
}

/** Google Gemini image models (generateContent with an IMAGE response). */
async function generateGemini({ apiKey, model, prompt, kind, reference, fetchImpl }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const parts = [{ text: prompt }];
  if (reference) parts.push({ inline_data: { mime_type: reference.mimeType, data: Buffer.from(reference.data).toString('base64') } });
  const body = {
    contents: [{ role: 'user', parts }],
    generationConfig: {
      responseModalities: ['TEXT', 'IMAGE'],
      imageConfig: { aspectRatio: kind === 'cursor' ? '1:1' : '16:9' },
    },
  };
  const res = await withTimeout(fetchImpl, url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new AiError(friendlyError(res.status, await readError(res), 'Google Gemini'), res.status);
  const json = await res.json();
  const outParts = json?.candidates?.[0]?.content?.parts || [];
  for (const p of outParts) {
    const inline = p.inlineData || p.inline_data;
    if (inline?.data) return imageResult(Buffer.from(inline.data, 'base64'), inline.mimeType || inline.mime_type);
  }
  const blocked = json?.promptFeedback?.blockReason;
  if (blocked) throw new AiError(`Google Gemini declined this prompt (${blocked}). Try rewording it.`);
  const text = outParts.map((p) => p.text).filter(Boolean).join(' ').slice(0, 200);
  throw new AiError(`Google Gemini did not send back an image.${text ? ` It said: ${text}` : ''}`);
}

/**
 * Generates one image.
 * @param {object} req
 * @param {'openai'|'gemini'|'compatible'} req.provider
 * @param {string} req.apiKey
 * @param {string} req.model
 * @param {string} req.prompt
 * @param {'wallpaper'|'cursor'} req.kind
 * @param {{data: Uint8Array, mimeType: string}} [req.reference] optional uploaded image
 * @param {string} [req.baseUrl] for OpenAI-compatible services
 * @param {string} [req.quality] low | medium | high (gpt-image models)
 * @param {typeof fetch} [req.fetchImpl] injectable for tests
 * @returns {Promise<{data: Buffer, mimeType: string, revisedPrompt?: string}>}
 */
async function generateImage(req) {
  const fetchImpl = req.fetchImpl || globalThis.fetch;
  if (!req.apiKey) throw new AiError('Add your API key in Settings > AI keys first.');
  if (!req.prompt) throw new AiError('The prompt is empty.');
  switch (req.provider) {
    case 'openai':
      return generateOpenAI({ ...req, fetchImpl, baseUrl: '', providerName: 'OpenAI' });
    case 'compatible':
      if (!/^https?:\/\//i.test(req.baseUrl || '')) throw new AiError('Enter the base URL of your OpenAI-compatible service in Settings.');
      return generateOpenAI({ ...req, fetchImpl, providerName: 'The AI service' });
    case 'gemini':
      return generateGemini({ ...req, fetchImpl });
    default:
      throw new AiError(`Unknown AI provider: ${req.provider}`);
  }
}

module.exports = { PROVIDERS, generateImage, friendlyError, sniffImageType, AiError };
