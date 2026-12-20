'use strict';

// Sharing Planner between computers through a folder they can all reach: a NAS share
// (e.g. \\MYCLOUD\Public\Planner or /Volumes/Public/Planner) or a cloud-synced folder.
//
//   <folder>/planner-data.json      the shared tasks, lists and notes
//   <folder>/images/                the shared task pictures
//
// Each computer keeps working on its own copy in userData (store.js), so Planner still
// opens and saves when the folder can't be reached (NAS off, laptop away from home).
// Whenever the folder is reachable the two are merged (merge.js) against the last
// version they had in common (userData/sync-base.json), so changes made on two computers
// at the same time are combined rather than overwritten. The shared file is checked every
// couple of seconds, which works on network drives where change events don't arrive.

const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const { migrate } = require('./migrate');
const { mergePlanner, sameData, isBlank } = require('./merge');
const { Images, usedImageIds } = require('./images');

const POLL_MS = 2000;
const RETRY_MS = 15000;
const PRUNE_EVERY_MS = 5 * 60 * 1000;
const FILE = 'planner-data.json';

class Sync {
  /**
   * store:   the local Store
   * localDir: userData (config, base and local pictures live here)
   * onMerged(data): called when the local data changed because of the shared file
   */
  constructor({ store, localDir, log = console, onMerged = () => {} }) {
    this.store = store;
    this.localDir = localDir;
    this.log = log;
    this.onMerged = onMerged;
    this.configFile = path.join(localDir, 'data-folder.json');
    this.baseFile = path.join(localDir, 'sync-base.json');
    this.folder = null;
    this.status = 'off'; // off | ok | offline | newer
    this.queue = Promise.resolve();
    this.timer = null;
    this.retry = null;
    this.prunedAt = 0;
    this.baseRaw = null; // the shared file's text that sync-base.json holds
    this.lastRaw = null; // the shared file's text as last read or written
    try { this.folder = JSON.parse(fs.readFileSync(this.configFile, 'utf8')).folder || null; } catch (e) { /* none set */ }
  }

  get file() { return this.folder && path.join(this.folder, FILE); }

  start(syncNow = true) {
    if (!this.folder || this.store.readOnly) return;
    fs.watchFile(this.file, { interval: POLL_MS }, (cur, prev) => {
      if (cur.mtimeMs !== prev.mtimeMs || cur.size !== prev.size) this.schedule(0);
    });
    this.retry = setInterval(() => this.schedule(0), RETRY_MS);
    if (syncNow) this.schedule(0);
  }

  stop() {
    if (this.file) fs.unwatchFile(this.file);
    clearInterval(this.retry);
    clearTimeout(this.timer);
    this.retry = null;
  }

  /** Sync soon (local saves are bunched up so typing doesn't write the share on every key). */
  schedule(delay = 400) {
    if (!this.folder) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.run(), delay);
  }

  /** Sync now; runs one at a time. Resolves with the status. */
  run() {
    this.queue = this.queue.then(() => this._sync()).catch(e => {
      this.status = 'offline';
      this.log.warn('[sync] shared folder not reachable:', e.message);
    }).then(() => this.status);
    return this.queue;
  }

  async _sync() {
    if (!this.folder || this.store.readOnly) return;
    const folder = this.folder;
    await fsp.access(folder); // never create the folder itself: a missing NAS mount must not become a local folder
    const theirsRaw = await fsp.readFile(this.file, 'utf8').catch(e => { if (e.code === 'ENOENT') return null; throw e; });
    let mine = this.store.data;
    let merged = mine;
    // The base must be a version both sides really had. Our own write only counts once it is
    // read back unchanged: another computer can swap in its file at the same moment (renames
    // on a share can't be made all-or-nothing), and taking what we wrote as the base would then
    // make its tasks look deleted, or ours lost.
    let common = null;
    if (theirsRaw !== null && theirsRaw === this.lastRaw && this.baseRaw !== theirsRaw) {
      try { this._writeBase(JSON.parse(theirsRaw)); this.baseRaw = theirsRaw; } catch (e) { /* unreadable: leave the base */ }
    }
    if (theirsRaw !== null && theirsRaw !== this.lastRaw) {
      let parsed;
      try { parsed = JSON.parse(theirsRaw); } catch (e) {
        // Half-written by a cloud sync client, most likely: try again shortly.
        this.log.warn('[sync] shared file unreadable, will retry');
        this.schedule(POLL_MS);
        return;
      }
      const m = migrate(parsed);
      if (m.newer) {
        this.status = 'newer';
        this.log.warn('[sync] shared file is from a newer Planner; update this computer to keep syncing');
        return;
      }
      const base = this._readBase();
      // A new computer joining takes what's there; a new folder takes this computer's data.
      merged = base ? mergePlanner(base, mine, m.data) : isBlank(mine) ? m.data : isBlank(m.data) ? mine : mergePlanner(null, mine, m.data);
      if (!base) this.store.backup('before-joining-folder');
      common = m.data;
    }
    if (folder !== this.folder) return; // the folder was changed meanwhile

    // Pictures first, so no computer sees a task before its picture.
    await this._syncImages(merged);

    // While the shared folder was being read and the pictures copied, this computer may have
    // saved again (a task typed just now). Fold that in rather than saving over it. Nothing
    // awaits between here and store.save, so no other save can slip in.
    const now = this.store.data;
    if (now !== mine) {
      merged = merged === mine ? now : mergePlanner(mine, now, merged);
      mine = now;
    }
    if (!sameData(merged, mine)) {
      this.store.save(merged);
      merged = this.store.data;
      this.onMerged(merged);
    }
    const shared = theirsRaw !== null && !sameData(JSON.parse(theirsRaw), merged) ? null : theirsRaw;
    if (shared === null) {
      // Write next to the file under a name of our own, then swap it in.
      const text = JSON.stringify(merged, null, 2);
      const tmp = path.join(folder, `.${FILE}.${os.hostname().replace(/[^\w-]/g, '_')}-${process.pid}-${Math.random().toString(36).slice(2, 8)}.tmp`);
      await fsp.writeFile(tmp, text);
      const now = await fsp.readFile(this.file, 'utf8').catch(() => null);
      if (now !== theirsRaw) { await fsp.rm(tmp, { force: true }); this.schedule(0); return; } // changed while we merged: go again
      await fsp.rename(tmp, this.file);
      this.lastRaw = text;
      if (common) { this._writeBase(common); this.baseRaw = theirsRaw; }
    } else {
      this.lastRaw = theirsRaw;
      this._writeBase(merged);
      this.baseRaw = theirsRaw;
    }
    this.status = 'ok';
  }

  async _syncImages(data) {
    const remote = path.join(this.folder, 'images');
    const local = path.join(this.localDir, 'images');
    await fsp.mkdir(remote, { recursive: true });
    await fsp.mkdir(local, { recursive: true });
    const want = new Set(usedImageIds(data));
    const [rn, ln] = await Promise.all([fsp.readdir(remote), fsp.readdir(local)]);
    const R = new Set(rn), L = new Set(ln);
    const ours = n => want.has(n.split('.')[0]) && !n.endsWith('.tmp');
    for (const n of ln) if (ours(n) && !R.has(n)) await copy(path.join(local, n), path.join(remote, n));
    for (const n of rn) if (ours(n) && !L.has(n)) await copy(path.join(remote, n), path.join(local, n));
    if (Date.now() - this.prunedAt > PRUNE_EVERY_MS) {
      this.prunedAt = Date.now();
      new Images(this.folder, { log: this.log }).prune([...want]);
    }
  }

  _readBase() {
    try {
      const b = JSON.parse(fs.readFileSync(this.baseFile, 'utf8'));
      return b.folder === this.folder ? b.data : null;
    } catch (e) { return null; }
  }

  _writeBase(data) {
    try { fs.writeFileSync(this.baseFile, JSON.stringify({ folder: this.folder, data })); } catch (e) { this.log.warn('[sync] could not save base', e.message); }
  }

  /** Use another folder (null = this computer only). Joins whatever is already there. */
  async setFolder(folder) {
    this.stop();
    this.store.backup('before-folder-change');
    this.folder = folder || null;
    this.lastRaw = null;
    this.baseRaw = null;
    this.status = this.folder ? 'offline' : 'off';
    fs.writeFileSync(this.configFile, JSON.stringify({ folder: this.folder }));
    this.start(false);
    return this.folder ? this.run() : this.status;
  }
}

async function copy(from, to) {
  const tmp = to + '.tmp';
  await fsp.copyFile(from, tmp);
  await fsp.rename(tmp, to);
}

module.exports = { Sync };
