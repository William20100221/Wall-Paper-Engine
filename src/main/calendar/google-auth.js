/*
 * Driftwall - Windows personalization app
 * Copyright (c) 2026 William (William20100221). Licensed under the MIT License.
 *
 * calendar/google-auth.js - "Sign in with Google" for a desktop app.
 *
 * This follows Google's guide "OAuth 2.0 for Desktop Apps":
 *   1. Driftwall starts a tiny web server on this PC only (127.0.0.1) on a
 *      random free port.
 *   2. It opens Google's sign-in page in your normal web browser. Google does
 *      not allow sign-in inside an app's own window, and your browser is where
 *      you are already signed in anyway.
 *   3. After you say yes, Google sends the browser back to that tiny server
 *      with a one-time code. The server only ever answers on this PC.
 *   4. Driftwall swaps the code for tokens. PKCE (a random secret made for
 *      this one sign-in) makes sure only this copy of Driftwall can do that.
 *
 * Driftwall asks for read-only calendar access and nothing else, so it can
 * see your events but can never add, change or delete anything.
 */
'use strict';

const crypto = require('node:crypto');
const http = require('node:http');

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.readonly';
const SIGN_IN_TIMEOUT_MS = 5 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 30 * 1000;

class AuthError extends Error {
  /** @param {string} message @param {string} [code] e.g. 'invalid_grant', 'cancelled' */
  constructor(message, code) {
    super(message);
    this.name = 'AuthError';
    this.code = code || 'auth';
  }
}

function base64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** A random PKCE verifier and its SHA-256 challenge (RFC 7636). */
function createPkce() {
  const verifier = base64url(crypto.randomBytes(48));
  const challenge = base64url(crypto.createHash('sha256').update(verifier).digest());
  return { verifier, challenge };
}

/** Google client IDs look like "1234-abc.apps.googleusercontent.com". */
function isValidClientId(id) {
  return /^[\w-]+\.apps\.googleusercontent\.com$/.test(String(id || '').trim());
}

/**
 * Reads the JSON file Google lets you download when you create a client.
 * @returns {{clientId: string, clientSecret: string}}
 */
function parseClientJson(text) {
  let data;
  try {
    data = JSON.parse(String(text));
  } catch {
    throw new AuthError('That file is not the JSON file from Google Cloud. Download it again from Clients in Google Auth Platform.');
  }
  if (data && data.web && !data.installed) {
    throw new AuthError('This client is a "Web application" client. Create a new client and choose "Desktop app" as the application type.');
  }
  const c = data && (data.installed || data);
  const clientId = String((c && c.client_id) || '').trim();
  const clientSecret = String((c && c.client_secret) || '').trim();
  if (!isValidClientId(clientId)) throw new AuthError('No Desktop app client ID was found in that file.');
  if (!clientSecret) throw new AuthError('That file has no client secret. Download the JSON again right after creating the client.');
  return { clientId, clientSecret };
}

function buildAuthUrl({ clientId, redirectUri, challenge, state }) {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: CALENDAR_SCOPE,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state,
    // A refresh token lets Driftwall keep your calendar up to date without
    // asking you to sign in every hour. "consent" makes Google send one even
    // if you signed in before.
    access_type: 'offline',
    prompt: 'consent',
  });
  return `${AUTH_URL}?${params}`;
}

const PAGE_STYLE = 'body{font:16px/1.5 "Segoe UI",system-ui,sans-serif;background:#f6f6fa;color:#1d1d24;display:grid;place-items:center;height:100vh;margin:0}'
  + 'main{background:#fff;border:1px solid #e4e4ec;border-radius:18px;padding:32px 40px;max-width:420px;text-align:center;box-shadow:0 8px 30px rgba(20,20,40,.08)}'
  + 'h1{font-size:20px;margin:0 0 8px}p{margin:0;color:#55556a}'
  + '@media (prefers-color-scheme:dark){body{background:#111116;color:#e7e7ee}main{background:#1b1b22;border-color:#2c2c36}p{color:#a5a5b8}}';

function page(title, text) {
  const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Driftwall</title><style>${PAGE_STYLE}</style></head>`
    + `<body><main><h1>${esc(title)}</h1><p>${esc(text)}</p></main></body></html>`;
}

/**
 * Starts the one-time local server that receives Google's answer.
 * @returns {Promise<{redirectUri: string, result: Promise<string>, close: () => void}>}
 *   result resolves with the authorization code.
 */
function startLoopbackServer({ state, timeoutMs = SIGN_IN_TIMEOUT_MS, signal } = {}) {
  return new Promise((resolveServer, rejectServer) => {
    let settle;
    const result = new Promise((resolve, reject) => { settle = { resolve, reject }; });
    result.catch(() => {}); // the caller may stop listening (e.g. after a cancel)
    let done = false;
    let timer = null;

    const server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');
      const params = url.searchParams;
      // Browsers also ask for /favicon.ico and the like: ignore anything that
      // is not Google's answer for this sign-in.
      if (url.pathname !== '/' || params.get('state') !== state) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('Not found');
        return;
      }
      const headers = { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'", 'Cache-Control': 'no-store' };
      if (done) {
        res.writeHead(200, headers);
        res.end(page('Already done', 'You can close this tab and go back to Driftwall.'));
        return;
      }
      const error = params.get('error');
      const code = params.get('code');
      if (error || !code) {
        res.writeHead(200, headers);
        res.end(page('Sign-in was cancelled', 'Nothing was shared. You can close this tab and try again in Driftwall.'));
        finish(new AuthError(error === 'access_denied' ? 'Sign-in was cancelled in the browser.' : `Google did not sign you in (${error || 'no code'}).`, 'cancelled'));
        return;
      }
      res.writeHead(200, headers);
      res.end(page('You\'re signed in', 'Driftwall can now show your calendar. You can close this tab.'));
      finish(null, code);
    });

    function finish(err, code) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      // Give the browser a moment to receive the page before closing.
      setTimeout(() => server.close(), 500).unref?.();
      if (err) settle.reject(err); else settle.resolve(code);
    }
    const close = () => finish(new AuthError('Sign-in was cancelled.', 'cancelled'));
    if (signal) {
      if (signal.aborted) { rejectServer(new AuthError('Sign-in was cancelled.', 'cancelled')); return; }
      signal.addEventListener('abort', close, { once: true });
    }

    server.on('error', (err) => { if (!done) rejectServer(new AuthError(`Could not start the sign-in helper: ${err.message}`)); });
    // Only this PC can connect: 127.0.0.1, never the network.
    server.listen(0, '127.0.0.1', () => {
      timer = setTimeout(() => finish(new AuthError('Sign-in took too long, so Driftwall stopped waiting. Please try again.', 'timeout')), timeoutMs);
      timer.unref?.();
      resolveServer({ redirectUri: `http://127.0.0.1:${server.address().port}`, result, close });
    });
  });
}

async function postForm(fetchImpl, url, form) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
  let res;
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(form).toString(),
      signal: ctrl.signal,
    });
  } catch (err) {
    throw new AuthError(`Could not reach Google. Check your internet connection. (${err.name === 'AbortError' ? 'timed out' : err.message})`, 'network');
  } finally {
    clearTimeout(t);
  }
  let body = {};
  try { body = await res.json(); } catch { /* not JSON */ }
  return { res, body };
}

/** Turns a token endpoint error into words a person can act on. */
function tokenError(body, status) {
  const code = body && body.error;
  if (code === 'invalid_client' || code === 'unauthorized_client') {
    return new AuthError('Google did not accept the client ID or secret. Check that both come from the same "Desktop app" client.', code);
  }
  if (code === 'invalid_grant') {
    return new AuthError('Google asked you to sign in again.', 'invalid_grant');
  }
  const detail = (body && (body.error_description || body.error)) || `HTTP ${status}`;
  return new AuthError(`Google sign-in failed: ${detail}`, code || 'auth');
}

function readTokens(body, now) {
  return {
    accessToken: body.access_token,
    expiresAt: now + Math.max(60, Number(body.expires_in) || 3600) * 1000,
    refreshToken: body.refresh_token || '',
    scope: String(body.scope || ''),
  };
}

/**
 * Signs in with Google in the user's browser.
 * @param {object} opts
 * @param {string} opts.clientId
 * @param {string} opts.clientSecret Google requires it for Desktop app
 *   clients, even though it is not really secret in a desktop app (PKCE is
 *   what protects the sign-in).
 * @param {(url: string) => Promise<void>|void} opts.openExternal opens the browser
 * @param {typeof fetch} [opts.fetchImpl]
 * @param {AbortSignal} [opts.signal] cancels waiting
 * @param {number} [opts.timeoutMs]
 * @returns {Promise<{accessToken: string, refreshToken: string, expiresAt: number, scope: string}>}
 */
async function signIn({ clientId, clientSecret, openExternal, fetchImpl = globalThis.fetch, signal, timeoutMs, now = Date.now }) {
  if (!isValidClientId(clientId)) throw new AuthError('Add your Google client ID first (it ends in .apps.googleusercontent.com).', 'setup');
  if (!clientSecret) throw new AuthError('Add your Google client secret first.', 'setup');
  const { verifier, challenge } = createPkce();
  const state = base64url(crypto.randomBytes(24));
  const loop = await startLoopbackServer({ state, timeoutMs, signal });
  try {
    await openExternal(buildAuthUrl({ clientId, redirectUri: loop.redirectUri, challenge, state }));
  } catch (err) {
    loop.close();
    throw new AuthError(`Could not open your web browser: ${err.message}`);
  }
  const code = await loop.result;
  const { res, body } = await postForm(fetchImpl, TOKEN_URL, {
    code,
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: loop.redirectUri,
    grant_type: 'authorization_code',
    code_verifier: verifier,
  });
  if (!res.ok || !body.access_token) throw tokenError(body, res.status);
  const tokens = readTokens(body, now());
  // Google lets people untick single permissions on the consent screen.
  if (tokens.scope && !tokens.scope.split(/\s+/).includes(CALENDAR_SCOPE)) {
    revokeToken(tokens.refreshToken || tokens.accessToken, fetchImpl).catch(() => {});
    throw new AuthError('Driftwall needs permission to see your calendar. Sign in again and tick "See and download any calendar you can access".', 'scope');
  }
  if (!tokens.refreshToken) {
    throw new AuthError('Google did not give Driftwall a way to stay signed in. Remove Driftwall at myaccount.google.com/permissions and sign in again.', 'no_refresh');
  }
  return tokens;
}

/** Gets a fresh access token (they last about an hour). */
async function refreshAccessToken({ clientId, clientSecret, refreshToken, fetchImpl = globalThis.fetch, now = Date.now }) {
  const { res, body } = await postForm(fetchImpl, TOKEN_URL, {
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
  });
  if (!res.ok || !body.access_token) throw tokenError(body, res.status);
  return readTokens(body, now());
}

/** Tells Google to forget Driftwall's access (used when signing out). */
async function revokeToken(token, fetchImpl = globalThis.fetch) {
  if (!token) return;
  await postForm(fetchImpl, REVOKE_URL, { token });
}

module.exports = {
  signIn,
  refreshAccessToken,
  revokeToken,
  createPkce,
  buildAuthUrl,
  startLoopbackServer,
  parseClientJson,
  isValidClientId,
  AuthError,
  CALENDAR_SCOPE,
  AUTH_URL,
  TOKEN_URL,
};
