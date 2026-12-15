'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Store } = require('../src/main/store');
const { migrate, SCHEMA_VERSION } = require('../src/main/migrate');

const quiet = { info() {}, warn() {}, error() {} };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'planner-test-'));
const browserV1 = {
  version: 1, theme: 'dark', activeListId: 'L1',
  lists: [{ id: 'L1', name: 'Tasks', tasks: [
    { id: 'a', title: 'Buy milk', done: false, createdAt: 1, completedAt: null, due: null, reminder: null, subtasks: [] },
    { id: 'b', title: 'Pay bills', done: true, createdAt: 2, completedAt: 3, due: null, reminder: null, subtasks: [] },
  ] }],
};

test('fresh install creates a default file', () => {
  const dir = tmp();
  const s = new Store(dir, { appVersion: '0.2.0', log: quiet });
  const d = s.open();
  assert.equal(d.version, SCHEMA_VERSION);
  assert.equal(d.lists.length, 1);
  assert.ok(fs.existsSync(path.join(dir, 'planner-data.json')));
});

test('data from the browser version keeps every task', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'planner-data.json'), JSON.stringify(browserV1));
  const d = new Store(dir, { appVersion: '0.2.0', log: quiet }).open();
  assert.deepEqual(d.lists[0].tasks.map(t => t.title), ['Buy milk', 'Pay bills']);
  assert.equal(d.theme, 'dark');
});

test('unversioned data is migrated and backed up first', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'planner-data.json'), JSON.stringify({ tasks: [{ id: 'x', title: 'Old' }] }));
  const d = new Store(dir, { appVersion: '0.2.0', log: quiet }).open();
  assert.equal(d.version, SCHEMA_VERSION);
  assert.equal(d.lists[0].tasks[0].title, 'Old');
  const backups = fs.readdirSync(path.join(dir, 'backups'));
  assert.ok(backups.some(f => f.includes('before-migrate-v0-to-v1')), backups.join());
});

test('a new app version backs up the file once', () => {
  const dir = tmp();
  new Store(dir, { appVersion: '0.2.0', log: quiet }).open();
  new Store(dir, { appVersion: '0.3.0', log: quiet }).open();
  new Store(dir, { appVersion: '0.3.0', log: quiet }).open();
  const backups = fs.readdirSync(path.join(dir, 'backups'));
  assert.equal(backups.filter(f => f.includes('before-app-0.3.0')).length, 1);
});

test('saves survive a reopen', () => {
  const dir = tmp();
  const s = new Store(dir, { appVersion: '0.2.0', log: quiet });
  const d = s.open();
  d.lists[0].tasks.push({ id: 'n', title: 'New task' });
  s.save(d);
  const again = new Store(dir, { appVersion: '0.2.0', log: quiet }).open();
  assert.equal(again.lists[0].tasks[0].title, 'New task');
  assert.ok(!fs.existsSync(path.join(dir, 'planner-data.json.tmp')));
});

test('a damaged file is kept and the latest backup restored', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'planner-data.json'), JSON.stringify(browserV1));
  new Store(dir, { appVersion: '0.2.0', log: quiet }).open(); // makes a backup
  fs.writeFileSync(path.join(dir, 'planner-data.json'), '{"version":1, broken');
  const d = new Store(dir, { appVersion: '0.2.0', log: quiet }).open();
  assert.equal(d.lists[0].tasks.length, 2);
  assert.ok(fs.readdirSync(path.join(dir, 'backups')).some(f => f.includes('unreadable')));
});

test('data from a newer app version is never overwritten', () => {
  const dir = tmp();
  const future = { ...browserV1, version: SCHEMA_VERSION + 5, newField: 1 };
  fs.writeFileSync(path.join(dir, 'planner-data.json'), JSON.stringify(future));
  const s = new Store(dir, { appVersion: '0.2.0', log: quiet });
  s.open();
  assert.equal(s.readOnly, true);
  assert.equal(s.save({}), false);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'planner-data.json'), 'utf8')), future);
});

test('migrate does not mutate its input', () => {
  const input = { tasks: [] };
  migrate(input);
  assert.deepEqual(input, { tasks: [] });
});
