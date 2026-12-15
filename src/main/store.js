'use strict';

// Saves Planner's data as a JSON file, with safe writes and automatic backups.
//
//   <dataDir>/planner-data.json        your tasks
//   <dataDir>/backups/*.json           copies made before migrations and updates
//
// Writes go to a temporary file first and are then renamed over the real file,
// so a crash or power cut mid-save can't leave a half-written file behind.

const fs = require('fs');
const path = require('path');
const { migrate, defaultData } = require('./migrate');

const MAX_BACKUPS = 30;

class Store {
  constructor(dataDir, { appVersion = '0.0.0', log = console } = {}) {
    this.dir = dataDir;
    this.file = path.join(dataDir, 'planner-data.json');
    this.backupDir = path.join(dataDir, 'backups');
    this.appVersion = appVersion;
    this.log = log;
    this.readOnly = false; // set when the file came from a newer app version
    this.data = null;
    fs.mkdirSync(this.backupDir, { recursive: true });
  }

  /** Read the file, migrate it if needed, and return the data. */
  open() {
    let raw = null;
    let parsed = null;
    if (fs.existsSync(this.file)) {
      raw = fs.readFileSync(this.file, 'utf8');
      try {
        parsed = JSON.parse(raw);
      } catch (e) {
        // Keep the damaged file and fall back to the newest good backup.
        this.log.error('[store] data file is unreadable, restoring latest backup', e);
        this._copyAside(raw, 'unreadable');
        parsed = this._latestBackup();
      }
    }

    const result = migrate(parsed);
    this.data = result.data;

    if (result.newer) {
      this.readOnly = true;
      this.log.warn(`[store] data is schema v${result.from}, newer than this app understands; not saving`);
      return this.data;
    }

    const lastAppVersion = parsed && parsed.meta && parsed.meta.appVersion;
    if (parsed && (result.changed || lastAppVersion !== this.appVersion)) {
      this.backup(result.changed ? `before-migrate-v${result.from}-to-v${result.to}` : `before-app-${this.appVersion}`, raw);
    }
    if (result.changed || lastAppVersion !== this.appVersion || !parsed) this.save(this.data);
    return this.data;
  }

  save(data) {
    if (this.readOnly) return false;
    this.data = { ...data, meta: { ...(data.meta || {}), appVersion: this.appVersion, savedAt: new Date().toISOString() } };
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.file);
    return true;
  }

  /** Copy the current file (or given text) into backups/. */
  backup(reason, raw) {
    const text = raw ?? (fs.existsSync(this.file) ? fs.readFileSync(this.file, 'utf8') : null);
    if (text == null) return null;
    const out = this._copyAside(text, reason);
    this._prune();
    return out;
  }

  _copyAside(text, reason) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const out = path.join(this.backupDir, `planner-data-${stamp}-${reason.replace(/[^\w.-]/g, '_')}.json`);
    fs.writeFileSync(out, text);
    this.log.info('[store] backup written', out);
    return out;
  }

  _backups() {
    return fs.readdirSync(this.backupDir).filter(f => f.endsWith('.json')).sort();
  }

  _latestBackup() {
    for (const f of this._backups().reverse()) {
      try { return JSON.parse(fs.readFileSync(path.join(this.backupDir, f), 'utf8')); } catch (e) { /* try older */ }
    }
    return defaultData();
  }

  _prune() {
    const files = this._backups();
    for (const f of files.slice(0, Math.max(0, files.length - MAX_BACKUPS))) {
      fs.rmSync(path.join(this.backupDir, f), { force: true });
    }
  }
}

module.exports = { Store };
