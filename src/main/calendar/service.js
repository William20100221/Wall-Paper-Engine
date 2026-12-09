/*
 * Driftwall - Windows personalization app
 * Copyright (c) 2026 William (William20100221). Licensed under the MIT License.
 *
 * calendar/service.js - keeps your Google Calendar agenda up to date.
 *
 * - Your sign-in (a "refresh token") and your Google client secret are
 *   encrypted with Windows (DPAPI) in %APPDATA%\Driftwall\calendar-secrets.json.
 *   The short-lived access token is only kept in memory.
 * - Events are downloaded every few minutes, after the PC wakes up and when
 *   you press Refresh. They are kept in memory only, never written to disk.
 * - Nothing is ever sent anywhere except to Google.
 */
'use strict';

const auth = require('./google-auth');
const gcal = require('./google-calendar');

const SYNC_EVERY_MS = 5 * 60 * 1000;
const POSITIONS = ['top-right', 'top-left', 'bottom-right', 'bottom-left'];
const SIZES = ['small', 'medium', 'large'];
const LAYOUTS = ['week', 'agenda'];
const ICON_ROOM = ['none', 'top', 'left'];
const TESTING_NOTE = 'Google signs Driftwall out every 7 days while your Google Cloud app is in "Testing". Sign in again, or see "Stay signed in" in the setup steps.';

class CalendarService {
  /**
   * @param {object} opts
   * @param {() => object} opts.getSettings returns settings.calendar
   * @param {(patch: object) => void} opts.updateSettings
   * @param {{get(k: string): string, set(k: string, v: string): any, canPersist(): boolean}} opts.store encrypted storage
   * @param {(url: string) => Promise<void>} opts.openExternal opens the web browser
   * @param {() => void} [opts.onChange] called whenever anything the UI or desktop shows changes
   * @param {typeof fetch} [opts.fetchImpl]
   * @param {(msg: string) => void} [opts.log]
   * @param {() => number} [opts.now]
   */
  constructor({ getSettings, updateSettings, store, openExternal, onChange, fetchImpl, log, now }) {
    this.getSettings = getSettings;
    this.updateSettings = updateSettings;
    this.store = store;
    this.openExternal = openExternal;
    this.onChange = onChange || (() => {});
    this.fetchImpl = fetchImpl || ((...args) => globalThis.fetch(...args));
    this.log = log || (() => {});
    this.now = now || Date.now;
    this.access = null; // { token, expiresAt }
    this.calendars = [];
    this.events = [];
    this.prefs = { ...gcal.DEFAULT_PREFS }; // first day of the week, 24-hour time... from Google Calendar
    this.lastSync = 0;
    this.error = null; // { message, action? }
    this.problems = [];
    this.signInAbort = null;
    this.syncing = null; // the running sync, so two never overlap
    this.again = false; // settings changed during a sync: download once more after it
    this.signInId = 0; // goes up on every sign-out, so a download that started before is thrown away
    this.timer = null;
    this.retryTimer = null;
  }

  // ---- What the app knows ---------------------------------------------------

  get clientId() { return String(this.getSettings().clientId || ''); }
  get clientSecret() { return this.store.get('clientSecret'); }
  get refreshToken() { return this.store.get('refreshToken'); }

  /** A Google client has been added (setup step done). */
  isConfigured() { return auth.isValidClientId(this.clientId) && Boolean(this.clientSecret); }

  /** Signed in right now. */
  isConnected() { return this.isConfigured() && Boolean(this.refreshToken); }

  /** Was signed in, but Google ended the sign-in (e.g. the 7-day testing limit). */
  needsSignIn() { return !this.isConnected() && Boolean(this.getSettings().account); }

  /** Everything the Calendar page needs. Tokens and the secret never leave this file. */
  publicState() {
    const s = this.getSettings();
    return {
      configured: this.isConfigured(),
      connected: this.isConnected(),
      needsSignIn: this.needsSignIn(),
      signingIn: Boolean(this.signInAbort),
      syncing: Boolean(this.syncing),
      account: s.account || '',
      clientId: this.clientId,
      canPersist: this.store.canPersist(),
      calendars: this.calendars.map((c) => ({ ...c, shown: c.id in (s.choices || {}) ? Boolean(s.choices[c.id]) : c.selected })),
      events: this.events,
      prefs: this.prefs,
      lastSync: this.lastSync,
      error: this.error,
      problems: this.problems,
    };
  }

  /** What the calendar card on the desktop shows. */
  overlayData() {
    const s = this.getSettings();
    const connected = this.isConnected();
    const stale = connected && this.lastSync && this.now() - this.lastSync > 3 * SYNC_EVERY_MS;
    let message = '';
    if (!connected) message = 'Open Driftwall and sign in to Google again to see your calendar.';
    else if (!this.lastSync) message = this.error ? this.error.message : 'Loading your calendar...';
    else if (stale) message = 'Offline: showing your calendar from earlier.';
    return {
      layout: LAYOUTS.includes(s.layout) ? s.layout : 'week',
      weekMode: s.weekMode === 'rolling' ? 'rolling' : 'week',
      iconRoom: ICON_ROOM.includes(s.iconRoom) ? s.iconRoom : 'top',
      iconRows: s.iconRows,
      position: POSITIONS.includes(s.position) ? s.position : 'top-right',
      size: SIZES.includes(s.size) ? s.size : 'medium',
      daysAhead: s.daysAhead,
      details: s.showDetails === false || !s.showTitles ? 'off' : 'on',
      prefs: this.prefs,
      updatedAt: this.lastSync,
      message,
      // With "Show event names" off, names and notes never reach the wallpaper
      // at all; with "Show event details" off, notes don't.
      events: connected ? this.events.map((e) => ({
        title: s.showTitles ? e.title : 'Busy',
        location: s.showTitles ? e.location : '',
        description: s.showTitles && s.showDetails !== false ? e.description || '' : '',
        start: e.start,
        end: e.end,
        allDay: e.allDay,
        color: e.color,
        tentative: e.tentative,
      })) : [],
    };
  }

  /** Whether the desktop should show the calendar card at all. */
  wantsOverlay() {
    return Boolean(this.getSettings().showOnDesktop) && (this.isConnected() || this.needsSignIn());
  }

  // ---- Setup ------------------------------------------------------------------

  /** Saves the Google client made in the setup steps. */
  saveClient({ clientId, clientSecret }) {
    clientId = String(clientId || '').trim();
    clientSecret = String(clientSecret || '').trim();
    if (!auth.isValidClientId(clientId)) throw new Error('That does not look like a Google client ID. It ends in .apps.googleusercontent.com.');
    if (!clientSecret && !(clientId === this.clientId && this.clientSecret)) throw new Error('Paste the client secret too.');
    const changed = clientId !== this.clientId;
    if (changed && this.refreshToken) this.forgetSignIn();
    this.updateSettings({ clientId });
    if (clientSecret) this.store.set('clientSecret', clientSecret);
    this.error = null;
    this.onChange();
    return this.publicState();
  }

  /** Saves the client from the JSON file Google lets you download. */
  importClientJson(text) {
    return this.saveClient(auth.parseClientJson(text));
  }

  /** Removes the Google client and signs out. */
  async removeClient() {
    await this.signOut();
    this.store.set('clientSecret', '');
    this.updateSettings({ clientId: '' });
    this.onChange();
  }

  // ---- Signing in and out ---------------------------------------------------------

  async signIn() {
    if (!this.isConfigured()) throw new Error('Finish the setup steps first: add your Google client ID and secret.');
    if (this.signInAbort) this.signInAbort.abort();
    const ctrl = new AbortController();
    this.signInAbort = ctrl;
    this.error = null;
    this.onChange();
    try {
      const tokens = await auth.signIn({
        clientId: this.clientId,
        clientSecret: this.clientSecret,
        openExternal: this.openExternal,
        fetchImpl: this.fetchImpl,
        signal: ctrl.signal,
        now: this.now,
      });
      this.store.set('refreshToken', tokens.refreshToken);
      this.access = { token: tokens.accessToken, expiresAt: tokens.expiresAt };
      this.calendars = [];
      this.events = [];
      this.lastSync = 0;
    } finally {
      if (this.signInAbort === ctrl) this.signInAbort = null;
      this.onChange();
    }
    await this.sync();
    this.start();
    return this.publicState();
  }

  cancelSignIn() {
    if (this.signInAbort) this.signInAbort.abort();
  }

  /** Signs out and asks Google to forget Driftwall's access. */
  async signOut() {
    const token = this.refreshToken;
    this.forgetSignIn();
    this.updateSettings({ account: '' });
    this.error = null;
    this.onChange();
    if (token) await auth.revokeToken(token, this.fetchImpl).catch((e) => this.log(`calendar revoke: ${e.message}`));
  }

  forgetSignIn() {
    this.signInId++;
    this.store.set('refreshToken', '');
    this.access = null;
    this.calendars = [];
    this.events = [];
    this.lastSync = 0;
    this.problems = [];
    this.stop();
  }

  // ---- Keeping the agenda up to date ------------------------------------------------

  /** A valid access token, refreshing it when it is about to run out. */
  async accessToken({ force = false } = {}) {
    if (!force && this.access && this.access.expiresAt - this.now() > 60 * 1000) return this.access.token;
    const tokens = await auth.refreshAccessToken({
      clientId: this.clientId, clientSecret: this.clientSecret, refreshToken: this.refreshToken, fetchImpl: this.fetchImpl, now: this.now,
    });
    this.access = { token: tokens.accessToken, expiresAt: tokens.expiresAt };
    if (tokens.refreshToken) this.store.set('refreshToken', tokens.refreshToken);
    return this.access.token;
  }

  /** Downloads the agenda. Never throws: problems end up in `error`. */
  sync() {
    if (!this.isConnected()) return Promise.resolve(this.publicState());
    if (this.syncing) return this.syncing;
    this.syncing = this.syncNow().finally(() => {
      this.syncing = null;
      this.onChange();
    }).then((state) => {
      // The calendars or days changed while downloading: that download used the old ones.
      if (!this.again) return state;
      this.again = false;
      return this.sync();
    });
    this.onChange();
    return this.syncing;
  }

  async syncNow() {
    const s = this.getSettings();
    const signInId = this.signInId;
    const load = async (force) => gcal.fetchAgenda({
      accessToken: await this.accessToken({ force }), choices: s.choices || {}, daysAhead: s.daysAhead, now: this.now(), fetchImpl: this.fetchImpl,
    });
    try {
      let agenda;
      try {
        agenda = await load(false);
      } catch (err) {
        // The access token was refused: get a new one and try once more.
        if (err.code !== 'unauthorized') throw err;
        agenda = await load(true);
      }
      if (signInId !== this.signInId) return this.publicState(); // signed out meanwhile
      this.calendars = agenda.calendars;
      this.events = agenda.events;
      this.problems = agenda.problems;
      this.prefs = agenda.prefs || { ...gcal.DEFAULT_PREFS };
      this.lastSync = this.now();
      this.error = null;
      const primary = agenda.calendars.find((c) => c.primary);
      if (primary && primary.id !== s.account) this.updateSettings({ account: primary.id });
    } catch (err) {
      if (signInId !== this.signInId) return this.publicState(); // signed out meanwhile
      this.log(`calendar sync: ${err.code || ''} ${err.message}`);
      if (err.code === 'invalid_grant' || err.code === 'unauthorized' || err.code === 'scope') {
        // Google ended the sign-in. Keep the account name so the app can say
        // so (needsSignIn) and the desktop card can ask you to sign in again.
        this.forgetSignIn();
        this.error = err.code === 'scope' ? { message: err.message } : null;
        this.log(`calendar: signed out by Google. ${TESTING_NOTE}`);
      } else {
        // Offline, Google busy, API not turned on...: keep what we have and try again later.
        this.error = { message: err.message, action: err.action || null };
        // Right after Windows starts, the network is often not ready yet: try again soon.
        if (!this.lastSync && err.code === 'network') this.retrySoon();
      }
    }
    return this.publicState();
  }

  /** Downloads again when the calendars or days change; otherwise just redraws. */
  async settingsChanged(patch = {}) {
    if ('choices' in patch || 'daysAhead' in patch) {
      if (this.syncing) this.again = true;
      await this.sync();
    }
    else this.onChange();
  }

  /** Starts syncing every few minutes (when signed in). */
  start() {
    if (this.timer || !this.isConnected()) return;
    this.timer = setInterval(() => this.sync(), SYNC_EVERY_MS);
    this.timer.unref?.();
    if (!this.lastSync) this.sync();
  }

  stop() {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    if (this.retryTimer) { clearTimeout(this.retryTimer); this.retryTimer = null; }
  }

  retrySoon() {
    if (this.retryTimer) return;
    this.retryTimer = setTimeout(() => { this.retryTimer = null; this.sync(); }, 30 * 1000);
    this.retryTimer.unref?.();
  }

  /** After the PC wakes up or is unlocked, events may have changed. */
  wake() {
    if (!this.isConnected()) return;
    // The network often needs a few seconds after waking up.
    setTimeout(() => this.sync(), 5000).unref?.();
  }
}

module.exports = { CalendarService, POSITIONS, SIZES, LAYOUTS, ICON_ROOM, SYNC_EVERY_MS };
