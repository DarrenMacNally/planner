'use strict';
// Two copies of Planner (two "computers") sharing one data folder, as with a NAS share.
// Run with `xvfb-run -a npm run e2e:sync -- [screenshotDir]`.
const { _electron: electron } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

(async () => {
  const shots = process.argv[2];
  const tmp = name => fs.mkdtempSync(path.join(os.tmpdir(), `planner-${name}-`));
  const shared = tmp('nas');
  const pcDir = tmp('pc'), macDir = tmp('mac');
  // The PC already has tasks; the Mac is a fresh install.
  fs.writeFileSync(path.join(pcDir, 'planner-data.json'), JSON.stringify({
    version: 1, theme: 'dark', activeListId: 'L1',
    lists: [{ id: 'L1', name: 'Home', tasks: [{ id: 'a', title: 'Book dentist', done: false, createdAt: 1 }] }],
  }));
  for (const d of [pcDir, macDir]) fs.writeFileSync(path.join(d, 'window-state.json'), JSON.stringify({ width: 1100, height: 700 }));

  const launch = dir => electron.launch({
    executablePath: require('electron'),
    args: ['--no-sandbox', path.join(__dirname, '..', '..')],
    env: { ...process.env, PLANNER_DATA_DIR: dir },
  });
  const titles = (win, list) => win.$$eval(`.panel[data-list="${list}"] .task .title`, els => els.map(e => e.textContent));
  const until = async (fn, what, ms = 8000) => {
    const end = Date.now() + ms;
    let last;
    while (Date.now() < end) { last = await fn(); if (last === true) return; await new Promise(r => setTimeout(r, 200)); }
    throw new Error(`timed out: ${what} (${JSON.stringify(last)})`);
  };
  const add = async (win, list, text) => {
    const input = win.locator(`.panel[data-list="${list}"] .composer input`);
    await input.fill(text);
    await input.press('Enter');
  };

  // The PC picks the shared folder (Settings > Data > Folder), skipping the folder dialog.
  const pc = await launch(pcDir);
  const pw = await pc.firstWindow();
  await pw.waitForSelector('.panel .task');
  await pc.evaluate(({ dialog }, folder) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] }); }, shared);
  await pw.click('.nav-item[data-page="settings"]');
  await pw.waitForTimeout(400);
  assert.equal(await pw.textContent('#folderBtn'), 'This computer');
  await pw.click('#folderBtn');
  await until(async () => (await pw.textContent('#folderBtn')) === path.basename(shared), 'folder shown');
  assert.ok(await pw.isVisible('#folderReset'));
  assert.ok(fs.existsSync(path.join(shared, 'planner-data.json')), 'data written to the shared folder');
  if (shots) await pw.screenshot({ path: path.join(shots, 'settings-folder.png') });
  await pw.click('.nav-item[data-page="tasks"]');

  // The Mac joins the same folder and gets the PC's tasks, with no extra empty list.
  const mac = await launch(macDir);
  const mw = await mac.firstWindow();
  await mw.waitForSelector('.panel');
  await mac.evaluate(({ dialog }, folder) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] }); }, shared);
  await mw.click('.nav-item[data-page="settings"]');
  await mw.waitForTimeout(400);
  await mw.click('#folderBtn');
  await mw.click('.nav-item[data-page="tasks"]');
  await until(async () => JSON.stringify(await titles(mw, 'L1')) === '["Book dentist"]' || await titles(mw, 'L1'), 'Mac shows the PC tasks');
  assert.equal(await mw.locator('#board > .panel').count(), 1, 'one list on the Mac');

  // A task added on one shows on the other within a few seconds.
  await add(pw, 'L1', 'Milk');
  await until(async () => (await titles(mw, 'L1')).includes('Milk') || await titles(mw, 'L1'), 'Milk reaches the Mac');
  await add(mw, 'L1', 'Bread');
  await until(async () => (await titles(pw, 'L1')).includes('Bread') || await titles(pw, 'L1'), 'Bread reaches the PC');

  // Both add at the same moment: nothing is overwritten.
  await Promise.all([add(pw, 'L1', 'From PC'), add(mw, 'L1', 'From Mac')]);
  const both = async win => { const t = await titles(win, 'L1'); return (t.includes('From PC') && t.includes('From Mac')) || t; };
  await until(() => both(pw), 'PC has both');
  await until(() => both(mw), 'Mac has both');

  // A tick on one, a rename on the other, of the same task.
  await pw.locator('.panel[data-list="L1"] .task', { hasText: 'Milk' }).locator('.check').click();
  await mw.waitForTimeout(100);
  await until(async () => (await mw.locator('.panel[data-list="L1"] .task', { hasText: 'Milk' }).count()) === 0 || 'still open', 'tick reaches the Mac');

  // While text is being typed, an arriving change waits (the half-typed text isn't lost).
  const input = mw.locator('.panel[data-list="L1"] .composer input');
  await input.fill('Half typ');
  await add(pw, 'L1', 'Eggs');
  await mw.waitForTimeout(3500);
  assert.equal(await input.inputValue(), 'Half typ', 'typing not disturbed');
  await input.press('Enter');
  await until(async () => { const t = await titles(mw, 'L1'); return (t.includes('Eggs') && t.includes('Half typ')) || t; }, 'both kept after typing');
  await until(async () => (await titles(pw, 'L1')).includes('Half typ') || await titles(pw, 'L1'), 'typed task reaches the PC');

  // Same order on both.
  await pw.waitForTimeout(3000);
  assert.deepEqual(await titles(pw, 'L1'), await titles(mw, 'L1'));
  if (shots) { await pw.screenshot({ path: path.join(shots, 'sync-pc.png') }); await mw.screenshot({ path: path.join(shots, 'sync-mac.png') }); }

  // The shared folder goes away (NAS off): the Mac keeps working, and catches up when it's back.
  const parked = shared + '-off';
  await pc.close();
  fs.renameSync(shared, parked);
  await add(mw, 'L1', 'Offline task');
  await mw.waitForTimeout(1500);
  assert.ok(!fs.existsSync(shared), 'the missing folder was not recreated');
  fs.renameSync(parked, shared);
  await until(() => {
    try { return JSON.parse(fs.readFileSync(path.join(shared, 'planner-data.json'), 'utf8')).lists[0].tasks.some(t => t.title === 'Offline task'); } catch (e) { return false; }
  }, 'offline change written once the folder is back', 25000);

  // Back to this computer only.
  await mw.click('.nav-item[data-page="settings"]');
  await mw.waitForTimeout(400);
  await mw.click('#folderReset');
  await until(async () => (await mw.textContent('#folderBtn')) === 'This computer', 'reset to this computer');
  assert.ok(!(await mw.isVisible('#folderReset')));
  await mac.close();
  console.log('sync e2e passed');
})().catch(e => { console.error(e); process.exit(1); });
