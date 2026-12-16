'use strict';

// Pictures pasted onto tasks.
//
//   <dataDir>/images/<id>.<ext>        the picture as pasted
//   <dataDir>/images/<id>.thumb.webp   a smaller copy shown on the task (big pictures only)
//
// A task stores only { id, ext, thumb, w, h }; the files live here. Files no task
// (or pending undo) still uses are removed by prune().

const fs = require('fs');
const path = require('path');

const MAX_BYTES = 2 * 1024 * 1024;
const EXTS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'];
const NAME = /^([a-z0-9]{6,40})(?:\.thumb)?\.(png|jpe?g|gif|webp|bmp)$/;
const ID = /^[a-z0-9]{6,40}$/;
// A picture saved moments ago may not be in the saved data yet: leave it alone.
const GRACE_MS = 20000;

class Images {
  constructor(dataDir, { log = console } = {}) {
    this.dir = path.join(dataDir, 'images');
    this.log = log;
    fs.mkdirSync(this.dir, { recursive: true });
  }

  /** Full path for a file name, or null if the name isn't one of ours. */
  file(name) {
    if (typeof name !== 'string' || !NAME.test(name)) return null;
    return path.join(this.dir, name);
  }

  /** Write a picture (and its smaller copy). Bytes arrive as Uint8Array / ArrayBuffer. */
  save(id, ext, bytes, thumbBytes) {
    if (!ID.test(id || '') || !EXTS.includes(ext)) throw new Error('bad image name');
    const full = Buffer.from(bytes);
    if (!full.length || full.length > MAX_BYTES) throw new Error('image too large');
    this._write(`${id}.${ext}`, full);
    if (thumbBytes) this._write(`${id}.thumb.webp`, Buffer.from(thumbBytes));
    return true;
  }

  _write(name, buf) {
    const target = path.join(this.dir, name);
    const tmp = target + '.tmp';
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, target);
  }

  /** Delete every picture whose id is not in `keep`. Returns the names removed. */
  prune(keep, now = Date.now()) {
    const ids = new Set((keep || []).filter(id => typeof id === 'string'));
    const removed = [];
    let names = [];
    try { names = fs.readdirSync(this.dir); } catch (e) { return removed; }
    for (const name of names) {
      const m = name.match(NAME) || (name.endsWith('.tmp') && [null, null]);
      if (!m || ids.has(m[1])) continue;
      const p = path.join(this.dir, name);
      try {
        if (now - fs.statSync(p).mtimeMs < GRACE_MS) continue;
        fs.unlinkSync(p);
        removed.push(name);
      } catch (e) { this.log.warn('[images] could not remove', name, e.message); }
    }
    if (removed.length) this.log.info(`[images] removed ${removed.length} unused file(s)`);
    return removed;
  }
}

/** Ids of every picture the saved data refers to. */
function usedImageIds(data) {
  const ids = [];
  for (const list of (data && Array.isArray(data.lists) ? data.lists : [])) {
    for (const t of (Array.isArray(list.tasks) ? list.tasks : [])) {
      if (t && t.image && typeof t.image.id === 'string') ids.push(t.image.id);
    }
  }
  return ids;
}

module.exports = { Images, usedImageIds, MAX_BYTES, GRACE_MS };
