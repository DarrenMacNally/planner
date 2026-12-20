'use strict';
// End-to-end check of the desktop app: run with `xvfb-run -a npm run e2e -- [screenshotDir]`.
const { _electron: electron } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

(async () => {
  const shots = process.argv[2];
  const shot = async (win, name) => { if (shots) await win.screenshot({ path: path.join(shots, name + '.png') }); };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planner-e2e-'));
  // Data exactly as the 0.2.0 single-list app saved it.
  fs.writeFileSync(path.join(dir, 'planner-data.json'), JSON.stringify({
    version: 1, theme: 'light', activeListId: 'L1',
    lists: [{ id: 'L1', name: 'Tasks', tasks: [
      { id: 'a', title: 'Book dentist', done: false, createdAt: 1 },
      { id: 'b', title: 'Renew car insurance', done: false, createdAt: 2 },
      { id: 'c', title: 'Back up photos to the NAS', done: true, createdAt: 3, completedAt: Date.now() },
    ] }],
    meta: { appVersion: '0.2.0' },
  }));
  fs.writeFileSync(path.join(dir, 'window-state.json'), JSON.stringify({ width: 1240, height: 760 }));
  // A leftover picture no task uses: removed on launch.
  fs.mkdirSync(path.join(dir, 'images'));
  const orphan = path.join(dir, 'images', 'orphan123.png');
  fs.writeFileSync(orphan, 'x');
  fs.utimesSync(orphan, new Date(2020, 0, 1), new Date(2020, 0, 1));

  const launch = () => electron.launch({
    executablePath: require('electron'),
    args: ['--no-sandbox', path.join(__dirname, '..', '..')],
    env: { ...process.env, PLANNER_DATA_DIR: dir },
  });
  const titles = (win, sel) => win.$$eval(sel, els => els.map(e => e.textContent));

  let app = await launch();
  let win = await app.firstWindow();
  await win.waitForSelector('.panel .task');
  await win.waitForTimeout(700);

  assert.ok(!fs.existsSync(orphan), 'unused picture removed on launch');

  // Existing tasks show up in the first list.
  assert.deepEqual(await titles(win, '.panel[data-list="L1"] .title'), ['Book dentist', 'Renew car insurance']);

  // New list, named straight away.
  await win.click('#addPanel');
  await win.waitForTimeout(500);
  await win.keyboard.type('Groceries');
  await win.keyboard.press('Enter');
  const groceries = win.locator('.panel', { hasText: 'Groceries' });
  await groceries.locator('.composer input').fill('Oat milk');
  await groceries.locator('.composer input').press('Enter');
  await groceries.locator('.composer input').fill('Bread');
  await groceries.locator('.composer input').press('Enter');
  await win.waitForTimeout(500);

  // Drag "Book dentist" into Groceries, between the two items.
  const src = await win.locator('.task', { hasText: 'Book dentist' }).boundingBox();
  const dst = await groceries.locator('.task', { hasText: 'Bread' }).boundingBox();
  await win.mouse.move(src.x + 60, src.y + src.height / 2);
  await win.mouse.down();
  await win.mouse.move(src.x + 70, src.y + src.height / 2 + 10, { steps: 4 });
  await win.mouse.move(dst.x + 60, dst.y + 6, { steps: 20 });
  await win.waitForTimeout(350);
  await shot(win, 'dragging');
  await win.mouse.up();
  await win.waitForTimeout(1500);
  assert.deepEqual(await titles(win, '.panel[data-list="L1"] .title'), ['Renew car insurance']);
  assert.deepEqual(await groceries.locator('.title').allTextContents(), ['Oat milk', 'Book dentist', 'Bread']);
  await shot(win, 'wide-light');
  // Ctrl+Z sends the dragged task home.
  await win.click('#pageTitle');
  await win.keyboard.press('Control+z');
  await win.waitForTimeout(800);
  assert.deepEqual(await titles(win, '.panel[data-list="L1"] .title'), ['Book dentist', 'Renew car insurance']);
  assert.deepEqual(await groceries.locator('.title').allTextContents(), ['Oat milk', 'Bread']);

  // Complete one, then look at Completed.
  await groceries.locator('.task', { hasText: 'Oat milk' }).locator('.check').click();
  await win.waitForTimeout(1100);
  await win.click('.nav-item[data-page="done"]');
  await win.waitForTimeout(700);
  assert.deepEqual(await titles(win, '.done-group h3'), ['Tasks', 'Groceries']);
  await shot(win, 'completed');

  // Dark mode and back to the board.
  await win.click('.nav-item[data-page="tasks"]');
  await win.click('#themeBtn');
  await win.waitForTimeout(900);
  await shot(win, 'wide-dark');

  // Compact view when the window is narrow.
  // Pull a list a little and let go: it springs back.
  const gHead = await groceries.locator('.panel-head').boundingBox();
  const grab = { x: gHead.x + gHead.width - 70, y: gHead.y + gHead.height / 2 };
  await win.mouse.move(grab.x, grab.y);
  await win.mouse.down();
  await win.mouse.move(grab.x - 40, grab.y - 90, { steps: 10 });
  await win.waitForTimeout(150);
  await shot(win, 'panel-tension');
  await win.mouse.up();
  await win.waitForTimeout(1400);
  assert.deepEqual(await titles(win, '.panel-name'), ['Tasks', 'Groceries']);

  // Pull it further: it pops off, and dropping it to the left reorders the lists.
  await win.mouse.move(grab.x, grab.y);
  await win.mouse.down();
  await win.mouse.move(grab.x - 120, grab.y + 20, { steps: 12 });
  await win.mouse.move(grab.x - 500, grab.y + 10, { steps: 24 });
  await win.waitForTimeout(250);
  await shot(win, 'panel-free');
  await win.waitForTimeout(400);
  await win.mouse.up();
  await win.waitForTimeout(1500);
  assert.deepEqual(await titles(win, '.panel-name'), ['Groceries', 'Tasks']);

  // Dragging from an empty add-a-task box pulls the list too.
  const box = await win.locator('.panel', { hasText: 'Tasks' }).first().locator('.composer input').boundingBox();
  await win.mouse.move(box.x + 40, box.y + box.height / 2);
  await win.mouse.down();
  await win.mouse.move(box.x + 60, box.y + 10, { steps: 6 });
  await win.waitForTimeout(120);
  assert.equal(await win.locator('.panel-ghost').count(), 1);
  await win.mouse.up();
  await win.waitForTimeout(1400);
  assert.deepEqual(await titles(win, '.panel-name'), ['Groceries', 'Tasks']);

  // Ctrl+Z puts the lists back.
  await win.click('#pageTitle');
  await win.keyboard.press('Control+z');
  await win.waitForTimeout(700);
  assert.deepEqual(await titles(win, '.panel-name'), ['Tasks', 'Groceries']);
  assert.deepEqual(await titles(win, '.panel[data-list="L1"] .title'), ['Book dentist', 'Renew car insurance']);
  assert.deepEqual(await groceries.locator('.title').allTextContents(), ['Bread']);

  // Drag to the bin: it pops up once the item comes free, and swallows it on release.
  const toBin = async (box, shotName, dx = 40) => {
    await win.mouse.move(box.x + dx, box.y + 14);
    await win.mouse.down();
    await win.mouse.move(box.x + dx, box.y + 200, { steps: 12 });
    await win.waitForTimeout(500);
    assert.ok(await win.locator('#binZone.show').count(), 'bin shows');
    const bb = await win.locator('#bin').boundingBox();
    await win.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2, { steps: 16 });
    await win.waitForTimeout(300);
    assert.ok(await win.locator('#bin.hot').count(), 'bin opens');
    await shot(win, shotName);
    await win.mouse.up();
    await win.waitForTimeout(1000);
  };
  await toBin(await groceries.locator('.task').first().boundingBox(), 'bin-task');
  assert.deepEqual(await groceries.locator('.title').allTextContents(), []);
  await win.click('#pageTitle');
  await win.keyboard.press('Control+z');
  await win.waitForTimeout(700);
  assert.deepEqual(await groceries.locator('.title').allTextContents(), ['Bread']);

  const head = await groceries.locator('.panel-head').boundingBox();
  await toBin(head, 'bin-list', head.width - 30);
  assert.deepEqual(await titles(win, '.panel-name'), ['Tasks']);
  await win.click('#pageTitle');
  await win.keyboard.press('Control+z');
  await win.waitForTimeout(900);
  assert.deepEqual(await titles(win, '.panel-name'), ['Tasks', 'Groceries']);
  assert.deepEqual(await groceries.locator('.title').allTextContents(), ['Bread']);
  assert.equal(await win.locator('.panel .more, #menu').count(), 0);

  // Settings: checking for updates in a dev build reports it couldn't check.
  await win.click('.nav-item[data-page="settings"]');
  await win.waitForTimeout(160);
  await shot(win, 'sidebar-moving');
  await win.waitForTimeout(130);
  await shot(win, 'settings-sweep');
  await win.waitForTimeout(500);
  await win.click('#checkBtn');
  await win.waitForFunction(() => document.getElementById('checkBtn').textContent.includes('check'));
  await shot(win, 'settings');
  // Launch on startup isn't offered in a development run (or on Linux): it would register Electron itself.
  assert.equal(await win.evaluate(() => window.plannerDesktop.launchAtLogin()), null);
  assert.equal(await win.$eval('#startupGroup', e => e.hidden), true);
  // Palette: open Light mode and change a colour.
  await win.click('[data-theme-edit="dark"] .expander-head');
  await win.waitForTimeout(500);
  const pageHex = win.locator('[data-theme-edit="dark"] .hex').first();
  await pageHex.fill('#101820');
  await pageHex.press('Enter');
  assert.equal(await win.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--page').trim()), '#101820');
  await shot(win, 'palette');
  await pageHex.fill('');
  await pageHex.press('Enter');
  await win.fill('#panelWidth', '420');
  await win.press('#panelWidth', 'Enter');
  await win.waitForTimeout(600);
  assert.equal(await win.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--panel-w').trim()), '420px');
  await win.fill('#panelWidth', '360');
  await win.press('#panelWidth', 'Enter');

  // Notes: type with formatting, add a page, delete it with the bin, Ctrl+Z brings it back.
  await win.click('.nav-item[data-page="notes"]');
  await win.waitForTimeout(700);
  await win.click('#noteEditor');
  await win.keyboard.type('Plan ');
  await win.click('[data-cmd="bold"]');
  await win.keyboard.type('trip');
  await win.click('#noteAdd');
  await win.waitForTimeout(300);
  await win.keyboard.type('Ideas');
  await win.keyboard.press('Enter');
  await win.waitForTimeout(400);
  assert.deepEqual(await titles(win, '.note-tab'), ['Note 1', 'Ideas']);
  await toBin(await win.locator('.note-tab').nth(1).boundingBox(), 'bin-note', 30);
  assert.deepEqual(await titles(win, '.note-tab'), ['Note 1']);
  await win.click('#pageTitle');
  await win.keyboard.press('Control+z');
  await win.waitForTimeout(800);
  assert.deepEqual(await titles(win, '.note-tab'), ['Note 1', 'Ideas']);
  await win.click('.note-tab >> nth=0');
  await win.waitForTimeout(400);
  assert.equal(await win.locator('#noteEditor b').textContent(), 'trip');
  // :name: turns into the emoji.
  await win.click('#noteEditor');
  await win.keyboard.press('End');
  await win.keyboard.type(' :tada:');
  assert.ok((await win.locator('#noteEditor').textContent()).includes('🎉'));
  await shot(win, 'notes');
  await win.click('.nav-item[data-page="tasks"]');
  await win.waitForTimeout(700);

  // Paste a picture onto a task: saved as a file, shown under the text, click to enlarge.
  await win.hover('.task[data-id="a"]');
  await win.evaluate(async () => {
    const c = new OffscreenCanvas(1200, 800), g = c.getContext('2d');
    const grad = g.createLinearGradient(0, 0, 1200, 800); grad.addColorStop(0, '#4f7cff'); grad.addColorStop(1, '#ffcf3f');
    g.fillStyle = grad; g.fillRect(0, 0, 1200, 800);
    const dt = new DataTransfer();
    dt.items.add(new File([await c.convertToBlob({ type: 'image/png' })], 'shot.png', { type: 'image/png' }));
    document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  await win.waitForFunction(() => { const i = document.querySelector('.task[data-id="a"] .pic'); return i && i.naturalWidth > 0; });
  const picId = await win.evaluate(() => __planner.state.lists[0].tasks.find(t => t.id === 'a').image.id);
  assert.ok(fs.existsSync(path.join(dir, 'images', picId + '.png')));
  assert.ok(fs.existsSync(path.join(dir, 'images', picId + '.thumb.webp')));
  await win.waitForTimeout(500);
  await shot(win, 'picture');
  await win.mouse.move(0, 0);
  await win.click('.task[data-id="a"] .pic');
  await win.waitForTimeout(650);
  assert.equal(await win.locator('.pic-view').count(), 1);
  await shot(win, 'picture-open');
  await win.mouse.click(30, 700);
  await win.waitForTimeout(600);
  assert.equal(await win.locator('.pic-view').count(), 0);
  assert.equal(await win.locator('.task.editing').count(), 0);

  // Reminders: its own board; a reminder with a time and an alert that's due shows a red dot.
  await win.click('.nav-item[data-page="reminders"]');
  await win.waitForTimeout(800);
  const remBox = win.locator('.page[data-page="reminders"] .composer > input').first();
  await remBox.click();
  await remBox.type('Dentist');
  await win.click('.composer .rem-date');
  await win.waitForTimeout(300);
  await shot(win, 'calendar');
  await win.click('.picker.cal .today');
  await win.click('.composer .rem-time');
  await win.waitForTimeout(300);
  await win.click('.picker.menu button:has-text("All day")');
  await win.click('.composer .rem-alert');
  await remBox.focus();
  await remBox.press('Enter');
  await win.waitForTimeout(500);
  assert.equal(await win.locator('.page[data-page="reminders"] .task.alerting').count(), 1);
  assert.equal(await win.locator('.nav-item[data-page="reminders"].alerting').count(), 1);
  await shot(win, 'reminders');
  await win.click('.nav-item[data-page="tasks"]');
  await win.waitForTimeout(700);

  // Ctrl+scroll zooms everything, within 75%..150%.
  const zoomBy = async (notches) => {
    await win.mouse.move(700, 400);
    await win.keyboard.down('Control');
    for (let i = 0; i < Math.abs(notches); i++) { await win.mouse.wheel(0, notches > 0 ? -100 : 100); await win.waitForTimeout(30); }
    await win.keyboard.up('Control');
    await win.waitForTimeout(700);
    return app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getZoomFactor());
  };
  assert.ok(Math.abs(await zoomBy(14) - 1.5) < .01);
  await shot(win, 'zoom-150');
  assert.ok(Math.abs(await zoomBy(-20) - .75) < .01);
  assert.ok(Math.abs(await zoomBy(5) - 1) < .01);

  // Compact view via the toggle.
  await win.click('#sizeBtn');
  await win.waitForTimeout(900);
  const width = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getBounds().width);
  assert.equal(width, 420);
  assert.ok(await win.locator('.shell.narrow').count());
  await win.click('.chip:has-text("Groceries")');
  await win.waitForTimeout(600);
  await shot(win, 'narrow-dark');
  await app.close();

  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'planner-data.json'), 'utf8'));
  assert.equal(saved.theme, 'dark');
  const taskLists = saved.lists.filter(l => l.kind === 'task');
  assert.deepEqual(saved.lists.filter(l => l.kind === 'task').map(l => l.name), ['Tasks', 'Groceries']);
  assert.deepEqual(saved.lists.filter(l => l.kind === 'reminder').map(l => l.name), ['Reminders']);
  assert.equal(saved.lists.find(l => l.kind === 'reminder').tasks[0].rem.alert, 15);
  assert.deepEqual(taskLists[0].tasks.filter(t => !t.done).map(t => t.title), ['Book dentist', 'Renew car insurance']);
  assert.deepEqual(taskLists[1].tasks.filter(t => !t.done).map(t => t.title), ['Bread']);
  assert.deepEqual(taskLists[1].tasks.filter(t => t.done).map(t => t.title), ['Oat milk']);
  assert.deepEqual(saved.notes.map(n => n.title), ['Note 1', 'Ideas']);
  assert.equal(taskLists[0].tasks.find(t => t.id === 'a').image.id, picId);
  assert.match(saved.notes[0].html, /Plan <b>trip 🎉<\/b>/);

  // Reopen: everything is still there, including the narrow size.
  app = await launch();
  win = await app.firstWindow();
  await win.waitForSelector('.panel.current .task');
  assert.deepEqual(await titles(win, '.panel.current .title'), ['Bread']);
  await app.close();
  console.log('e2e ok:', dir);
})().catch(e => { console.error(e); process.exit(1); });
