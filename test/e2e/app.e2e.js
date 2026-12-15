'use strict';
// End-to-end check of the desktop app: run with `xvfb-run node test/e2e/app.e2e.js [screenshotDir]`.
const { _electron: electron } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

(async () => {
  const shots = process.argv[2];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planner-e2e-'));
  fs.writeFileSync(path.join(dir, 'planner-data.json'), JSON.stringify({
    version: 1, theme: 'light', activeListId: 'L1',
    lists: [{ id: 'L1', name: 'Tasks', tasks: [
      { id: 'a', title: 'Book dentist', done: false, createdAt: 1 },
      { id: 'b', title: 'Renew car insurance', done: false, createdAt: 2 },
      { id: 'c', title: 'Back up photos to the NAS', done: true, createdAt: 3, completedAt: Date.now() },
    ] }],
  }));

  const launch = () => electron.launch({
    executablePath: require('electron'),
    args: ['--no-sandbox', path.join(__dirname, '..', '..')],
    env: { ...process.env, PLANNER_DATA_DIR: dir },
  });

  let app = await launch();
  let win = await app.firstWindow();
  await win.waitForSelector('#activeList .task');
  assert.deepEqual(await win.$$eval('#activeList .title', els => els.map(e => e.textContent)), ['Book dentist', 'Renew car insurance']);
  assert.match(await win.textContent('#today'), /v0\.2\.0/);
  if (shots) await win.screenshot({ path: path.join(shots, 'light.png') });

  await win.fill('#taskInput', 'Water the plants');
  await win.press('#taskInput', 'Enter');
  await win.click('#activeList .task:first-child .check');
  await win.waitForTimeout(1200);
  await win.click('#themeBtn');
  await win.waitForTimeout(900);
  if (shots) await win.screenshot({ path: path.join(shots, 'dark.png') });
  await app.close();

  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'planner-data.json'), 'utf8'));
  const tasks = saved.lists[0].tasks;
  assert.equal(saved.theme, 'dark');
  assert.equal(saved.meta.appVersion, '0.2.0');
  assert.ok(tasks.find(t => t.title === 'Water the plants' && !t.done));
  assert.ok(tasks.find(t => t.title === 'Book dentist' && t.done));

  // Reopen: everything is still there.
  app = await launch();
  win = await app.firstWindow();
  await win.waitForSelector('#activeList .task');
  assert.deepEqual(await win.$$eval('#activeList .title', els => els.map(e => e.textContent)), ['Renew car insurance', 'Water the plants']);
  assert.equal(await win.textContent('#doneCount'), '2');
  await app.close();
  console.log('e2e ok:', dir);
})().catch(e => { console.error(e); process.exit(1); });
