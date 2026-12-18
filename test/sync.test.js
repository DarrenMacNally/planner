'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Store } = require('../src/main/store');
const { Sync } = require('../src/main/sync');

const quiet = { info() {}, warn() {}, error() {} };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'planner-sync-'));
const task = (id, title) => ({ id, title, done: false });

// A "computer": its own userData folder, store and sync, all pointed at one shared folder.
function computer(shared, lists) {
  const dir = tmp();
  const store = new Store(dir, { appVersion: '1.0.0', log: quiet });
  store.open();
  if (lists) store.save({ ...store.data, lists });
  const merged = [];
  const sync = new Sync({ store, localDir: dir, log: quiet, onMerged: d => merged.push(d) });
  return { dir, store, sync, merged, async join() { await sync.setFolder(shared); sync.stop(); } };
}
const titles = s => s.store.data.lists.flatMap(l => l.tasks.map(t => t.title)).sort();
const edit = (s, fn) => { const d = structuredClone(s.store.data); fn(d); s.store.save(d); };

test('first computer fills the folder, a new one takes it over', async () => {
  const shared = tmp();
  const pc = computer(shared, [{ id: 'A', name: 'Home', tasks: [task('1', 'Milk')] }]);
  await pc.join();
  assert.ok(fs.existsSync(path.join(shared, 'planner-data.json')));
  const mac = computer(shared);
  await mac.join();
  assert.deepEqual(titles(mac), ['Milk']);
  assert.equal(mac.store.data.lists.length, 1, 'no extra empty list from the new computer');
});

test('changes made on two computers at once are combined', async () => {
  const shared = tmp();
  const pc = computer(shared, [{ id: 'A', name: 'Home', tasks: [task('1', 'Milk')] }]);
  await pc.join();
  const mac = computer(shared);
  await mac.join();
  edit(pc, d => d.lists[0].tasks.push(task('2', 'Bread')));
  edit(mac, d => d.lists[0].tasks.push(task('3', 'Eggs')));
  await pc.sync.run();
  await mac.sync.run();
  await pc.sync.run();
  assert.deepEqual(titles(pc), ['Bread', 'Eggs', 'Milk']);
  assert.deepEqual(titles(mac), ['Bread', 'Eggs', 'Milk']);
  assert.ok(pc.merged.length > 0, 'the page was told');
});

test('two computers with their own tasks joining keep everything, with a backup', async () => {
  const shared = tmp();
  const pc = computer(shared, [{ id: 'A', name: 'Home', tasks: [task('1', 'Milk')] }]);
  await pc.join();
  const mac = computer(shared, [{ id: 'B', name: 'Mac', tasks: [task('2', 'Dentist')] }]);
  await mac.join();
  assert.deepEqual(titles(mac), ['Dentist', 'Milk']);
  assert.ok(fs.readdirSync(path.join(mac.dir, 'backups')).some(f => f.includes('before-folder-change')));
});

test('an unreachable folder keeps working locally and catches up later', async () => {
  const shared = path.join(tmp(), 'nas');
  const pc = computer(shared, [{ id: 'A', name: 'Home', tasks: [task('1', 'Milk')] }]);
  await pc.join();
  assert.equal(pc.sync.status, 'offline');
  assert.ok(!fs.existsSync(shared), 'a missing share is never created');
  fs.mkdirSync(shared);
  assert.equal(await pc.sync.run(), 'ok');
  assert.ok(fs.existsSync(path.join(shared, 'planner-data.json')));
});

test('pictures travel with their tasks', async () => {
  const shared = tmp();
  const pc = computer(shared, [{ id: 'A', name: 'Home', tasks: [{ ...task('1', 'Photo'), image: { id: 'abcdef12', ext: 'png' } }] }]);
  fs.mkdirSync(path.join(pc.dir, 'images'), { recursive: true });
  fs.writeFileSync(path.join(pc.dir, 'images', 'abcdef12.png'), 'x');
  await pc.join();
  const mac = computer(shared);
  await mac.join();
  assert.ok(fs.existsSync(path.join(mac.dir, 'images', 'abcdef12.png')));
});

test('back to this computer only', async () => {
  const shared = tmp();
  const pc = computer(shared, [{ id: 'A', name: 'Home', tasks: [task('1', 'Milk')] }]);
  await pc.join();
  assert.equal(await pc.sync.setFolder(null), 'off');
  assert.equal(pc.sync.folder, null);
  assert.deepEqual(titles(pc), ['Milk']);
});
