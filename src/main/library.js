/*
 * Driftwall - Windows personalization app
 * Copyright (c) 2026 William (William20100221). Licensed under the MIT License.
 *
 * library.js - the user's collection of wallpapers and cursors.
 *
 * Every file the user adds (or that the AI studio creates) is copied into
 * %APPDATA%\Driftwall\library so it keeps working even if the original is
 * moved or deleted. The list itself is stored in library.json.
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
const cursors = require('./cursors');
const { looksLikeCursor, parseAni } = require('./curfile');
const { readJsonFile } = require('./settings');

const IMAGE_EXT = ['.jpg', '.jpeg', '.png', '.bmp', '.webp', '.jfif', '.avif'];
/** Picture types Windows can't always use as a wallpaper; main.js converts them to JPEG first. */
const CONVERT_EXT = ['.webp', '.avif'];
const GIF_EXT = ['.gif'];
const VIDEO_EXT = ['.mp4', '.webm', '.m4v', '.ogv', '.mkv'];
const WEB_EXT = ['.html', '.htm'];
const CURSOR_EXT = ['.cur', '.ani'];

/** Built-in animated scenes (drawn with code in src/live/scenes.js). */
const SCENES = [
  { id: 'scene:aurora', scene: 'aurora', name: 'Aurora Flow' },
  { id: 'scene:starfield', scene: 'starfield', name: 'Starfield Drift' },
  { id: 'scene:waves', scene: 'waves', name: 'Soft Waves' },
  { id: 'scene:bokeh', scene: 'bokeh', name: 'Bokeh Lights' },
];

/** Works out what kind of item a file is from its extension. */
function kindForFile(file) {
  const ext = path.extname(file).toLowerCase();
  if (IMAGE_EXT.includes(ext)) return 'image';
  if (GIF_EXT.includes(ext)) return 'gif';
  if (VIDEO_EXT.includes(ext)) return 'video';
  if (WEB_EXT.includes(ext)) return 'web';
  if (CURSOR_EXT.includes(ext)) return 'cursor';
  return null;
}

/** Does this folder hold a cursor pack (cursor files or an install.inf)? */
function isCursorFolder(dir) {
  return fs.readdirSync(dir).some((f) => kindForFile(f) === 'cursor' || f.toLowerCase().endsWith('.inf'));
}

/** "my_cool-wallpaper.jpg" -> "My cool wallpaper" */
function prettyName(file) {
  const base = path.basename(file, path.extname(file)).replace(/^\d+[\s._-]+/, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  return base ? base[0].toUpperCase() + base.slice(1) : 'Untitled';
}

class Library {
  /**
   * @param {string} dir      %APPDATA%\Driftwall
   * @param {string} assetDir the app's bundled assets folder
   */
  constructor(dir, assetDir) {
    this.root = path.join(dir, 'library');
    this.indexFile = path.join(dir, 'library.json');
    this.assetDir = assetDir;
    for (const sub of ['wallpapers', 'cursors', 'ai']) fs.mkdirSync(path.join(this.root, sub), { recursive: true });
    this.data = readJsonFile(this.indexFile, {});
    this.data.items = Array.isArray(this.data.items) ? this.data.items : [];
    this.data.cursorSets = Array.isArray(this.data.cursorSets) ? this.data.cursorSets : [];
    this.data.builtinsVersion = this.data.builtinsVersion || 0;
    this.installBuiltins();
  }

  save() {
    const tmp = `${this.indexFile}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.indexFile);
  }

  /**
   * Copies the sample wallpapers and cursor sets that ship with the app into
   * the library. Windows cannot read files inside the packaged app archive,
   * so they need to be real files on disk.
   */
  installBuiltins() {
    const BUILTINS_VERSION = 1;
    if (this.data.builtinsVersion >= BUILTINS_VERSION || !this.assetDir) return;
    const wallDir = path.join(this.assetDir, 'wallpapers');
    if (fs.existsSync(wallDir)) {
      for (const f of fs.readdirSync(wallDir).sort()) {
        if (kindForFile(f) !== 'image') continue;
        try { this.addFile(path.join(wallDir, f), { source: 'builtin' }); } catch { /* skip bad file */ }
      }
    }
    const curDir = path.join(this.assetDir, 'cursors');
    if (fs.existsSync(curDir)) {
      for (const setName of fs.readdirSync(curDir).sort()) {
        const setDir = path.join(curDir, setName);
        if (!fs.statSync(setDir).isDirectory()) continue;
        try { this.importCursorFolder(setDir, { source: 'builtin' }); } catch { /* skip */ }
      }
    }
    this.data.builtinsVersion = BUILTINS_VERSION;
    this.save();
  }

  /**
   * Adds `url` (a file:// link the UI can display) to an item. Animated .ani
   * cursors also get `previewUrl`: their first frame as a .cur, because
   * browsers can't draw .ani files.
   */
  toPublic(item) {
    if (!item) return null;
    if (item.kind === 'scene') return { ...item };
    const out = { ...item, url: pathToFileURL(item.file).href };
    if (item.kind === 'cursor' && item.file.toLowerCase().endsWith('.ani')) {
      const preview = this.aniPreview(item.file);
      if (preview) {
        out.previewUrl = pathToFileURL(preview.first).href;
        out.animated = true;
        out.frameUrls = preview.frames.map((f) => pathToFileURL(f).href);
        out.frameDelays = preview.delays;
      }
    }
    return out;
  }

  /** Extracts (once) the frames of an .ani file to small .cur files for previews. */
  aniPreview(file) {
    const dir = `${file}.frames`;
    const indexFile = path.join(dir, 'frames.json');
    try {
      if (fs.existsSync(indexFile)) return JSON.parse(fs.readFileSync(indexFile, 'utf8'));
      const ani = parseAni(fs.readFileSync(file));
      fs.mkdirSync(dir, { recursive: true });
      const files = ani.frames.slice(0, 64).map((buf, i) => {
        const f = path.join(dir, `${i}.cur`);
        fs.writeFileSync(f, buf);
        return f;
      });
      // Play the steps in the file's own order (a "seq" chunk can reuse frames).
      let steps = ani.sequence.map((frame, step) => ({ frame, step })).filter(({ frame }) => frame < files.length).slice(0, 128);
      if (!steps.length) steps = files.map((_, frame) => ({ frame, step: frame }));
      const frames = steps.map(({ frame }) => files[frame]);
      const delays = steps.map(({ step }) => Math.round(ani.rates[step] * (1000 / 60)));
      const info = { first: frames[0], frames, delays };
      fs.writeFileSync(indexFile, JSON.stringify(info));
      return info;
    } catch {
      return null; // unusual .ani: the UI falls back to an "Animated" label
    }
  }

  list() {
    const scenes = SCENES.map((s) => ({ ...s, kind: 'scene', source: 'builtin', addedAt: 0 }));
    return {
      items: [...this.data.items.map((i) => this.toPublic(i)), ...scenes],
      cursorSets: this.data.cursorSets.map((s) => ({ ...s })),
    };
  }

  get(id) {
    if (!id) return null;
    const scene = SCENES.find((s) => s.id === id);
    if (scene) return { ...scene, kind: 'scene', source: 'builtin' };
    return this.toPublic(this.data.items.find((i) => i.id === id));
  }

  /** Copies one file into the library and records it. */
  addFile(src, { source = 'import', name, kind } = {}) {
    kind = kind || kindForFile(src);
    if (!kind) throw new Error(`Driftwall can't use ${path.extname(src) || 'this'} files.`);
    if (kind === 'cursor' && !looksLikeCursor(fs.readFileSync(src))) {
      throw new Error(`${path.basename(src)} is not a valid .cur or .ani cursor.`);
    }
    const id = crypto.randomUUID();
    const sub = kind === 'cursor' ? 'cursors' : 'wallpapers';
    let ext = path.extname(src).toLowerCase();
    if (ext === '.jfif' || ext === '.jpeg') ext = '.jpg'; // same format, friendlier name for Windows
    const dest = path.join(this.root, sub, `${id}${ext}`);
    fs.copyFileSync(src, dest);
    const item = {
      id,
      kind,
      name: name || prettyName(src),
      file: dest,
      source,
      favorite: false,
      size: fs.statSync(dest).size,
      addedAt: Date.now(),
    };
    if (kind === 'cursor') item.role = cursors.guessRole(src);
    this.data.items.push(item);
    return item;
  }

  /**
   * Imports many files at once (from the file picker or drag and drop).
   * install.inf files are treated as complete cursor packs. A folder is a
   * cursor pack if it has cursor files (always, with `cursorFolders`);
   * otherwise its pictures and videos are added.
   * @returns {{added: object[], sets: object[], errors: string[]}}
   */
  importPaths(paths, { cursorFolders = false } = {}) {
    const added = [];
    const sets = [];
    const errors = [];
    for (const p of paths) {
      try {
        if (fs.statSync(p).isDirectory()) {
          if (cursorFolders || isCursorFolder(p)) {
            sets.push(this.importCursorFolder(p, { errors }));
          } else {
            // A folder of pictures or videos: add everything Driftwall can use.
            const files = fs.readdirSync(p).filter((f) => { const k = kindForFile(f); return k && k !== 'cursor'; }).sort();
            if (!files.length) throw new Error('That folder has no pictures, videos or cursors Driftwall can use.');
            for (const f of files) {
              try {
                added.push(this.toPublic(this.addFile(path.join(p, f))));
              } catch (err) {
                errors.push(`${f}: ${err.message}`);
              }
            }
          }
        } else if (path.extname(p).toLowerCase() === '.inf') {
          sets.push(this.importCursorFolder(path.dirname(p), { infFile: p, errors }));
        } else {
          added.push(this.toPublic(this.addFile(p)));
        }
      } catch (err) {
        errors.push(`${path.basename(p)}: ${err.message}`);
      }
    }
    this.save();
    return { added, sets, errors };
  }

  /**
   * Imports a folder of .cur/.ani files as one cursor set. If the folder has
   * an install.inf we use it to know which file is which pointer; otherwise
   * we guess from the file names.
   */
  importCursorFolder(dir, { infFile, source = 'import', errors = [] } = {}) {
    const entries = fs.readdirSync(dir);
    infFile = infFile || entries.filter((f) => f.toLowerCase().endsWith('.inf')).map((f) => path.join(dir, f))[0];
    let mapping = {};
    let name = prettyName(dir);
    if (infFile) {
      const parsed = cursors.parseInstallInf(fs.readFileSync(infFile, 'latin1'));
      mapping = parsed.files;
      if (parsed.name) name = parsed.name;
    }
    const byLower = new Map(entries.map((f) => [f.toLowerCase(), f]));
    const files = {};
    // 1) files named by install.inf
    for (const [role, file] of Object.entries(mapping)) {
      const real = byLower.get(file.toLowerCase());
      if (real) files[role] = path.join(dir, real);
    }
    // 2) remaining files, matched by name
    for (const f of entries) {
      if (kindForFile(f) !== 'cursor') continue;
      const full = path.join(dir, f);
      if (Object.values(files).includes(full)) continue;
      const role = cursors.guessRole(f);
      if (role && !files[role]) files[role] = full;
    }
    if (!Object.keys(files).length) throw new Error('No .cur or .ani files were found in that folder.');
    const roles = {};
    const problems = [];
    for (const [role, file] of Object.entries(files)) {
      const roleLabel = (cursors.ROLES.find((r) => r.id === role) || {}).label || role;
      // One damaged file should not stop the rest of the pack.
      try {
        const item = this.addFile(file, { source, name: `${name} - ${roleLabel}` });
        item.role = role;
        roles[role] = item.id;
      } catch (err) {
        problems.push(`${path.basename(file)}: ${err.message}`);
      }
    }
    if (!Object.keys(roles).length) throw new Error(problems[0] || 'No usable cursors were found in that folder.');
    errors.push(...problems);
    const set = { id: crypto.randomUUID(), name, roles, source, addedAt: Date.now() };
    this.data.cursorSets.push(set);
    return set;
  }

  /** Saves bytes created by the AI studio (or the cursor maker) as a new item. */
  addBuffer(buffer, { kind, ext, name, source = 'ai', prompt, role }) {
    const id = crypto.randomUUID();
    const sub = kind === 'cursor' ? 'cursors' : 'ai';
    const dest = path.join(this.root, sub, `${id}${ext}`);
    fs.writeFileSync(dest, buffer);
    const item = { id, kind, name, file: dest, source, favorite: false, size: buffer.length, addedAt: Date.now() };
    if (prompt) item.prompt = prompt;
    if (role) item.role = role;
    this.data.items.push(item);
    this.save();
    return this.toPublic(item);
  }

  update(id, patch) {
    const item = this.data.items.find((i) => i.id === id);
    if (!item) throw new Error('That item no longer exists.');
    for (const key of ['name', 'favorite', 'role']) if (key in patch) item[key] = patch[key];
    this.save();
    return this.toPublic(item);
  }

  /** Deletes an item and its file. Built-in scenes cannot be removed. */
  remove(id) {
    const idx = this.data.items.findIndex((i) => i.id === id);
    if (idx < 0) return false;
    const [item] = this.data.items.splice(idx, 1);
    try { fs.unlinkSync(item.file); } catch { /* already gone */ }
    try { fs.rmSync(`${item.file}.frames`, { recursive: true, force: true }); } catch { /* none */ }
    try { fs.rmSync(`${item.file}.jpg`, { force: true }); } catch { /* no converted copy */ }
    for (const set of this.data.cursorSets) {
      for (const [role, itemId] of Object.entries(set.roles)) if (itemId === id) delete set.roles[role];
    }
    this.save();
    return true;
  }

  // ---- Cursor sets ------------------------------------------------------

  saveCursorSet({ id, name, roles }) {
    let set = id && this.data.cursorSets.find((s) => s.id === id);
    if (!set) {
      set = { id: crypto.randomUUID(), name: name || 'My cursors', roles: {}, source: 'custom', addedAt: Date.now() };
      this.data.cursorSets.push(set);
    }
    if (name) set.name = name;
    if (roles) set.roles = { ...roles };
    this.save();
    return { ...set };
  }

  removeCursorSet(id) {
    this.data.cursorSets = this.data.cursorSets.filter((s) => s.id !== id);
    this.save();
  }

  /** Turns a set's role -> item id map into role -> file path, for applying. */
  resolveCursorSet(id) {
    const set = this.data.cursorSets.find((s) => s.id === id);
    if (!set) throw new Error('That cursor set no longer exists.');
    const files = {};
    for (const [role, itemId] of Object.entries(set.roles)) {
      const item = this.data.items.find((i) => i.id === itemId);
      if (item && fs.existsSync(item.file)) files[role] = item.file;
    }
    return { set, files };
  }
}

module.exports = { Library, kindForFile, prettyName, SCENES, CONVERT_EXT, IMAGE_EXT, GIF_EXT, VIDEO_EXT, WEB_EXT, CURSOR_EXT };
