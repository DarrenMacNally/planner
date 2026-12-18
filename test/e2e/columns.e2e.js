'use strict';
// Tall-window column layout: drags, bin, conversions, pages, compact, zoom and resizing.
// Run with `xvfb-run -a -s "-screen 0 2000x2000x24" node test/e2e/columns.e2e.js [screenshotDir]`.
const { _electron: electron } = require('playwright');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

(async () => {
  const shots = process.argv[2];
  const shot = async (win, name) => { if (shots) await win.screenshot({ path: path.join(shots, 'col-' + name + '.png') }); };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'planner-cols-'));
  const long = 'Family consumption data missing for firewood. Suspected bug from somebody in Discord.';
  const list = (id, name, n, kind = 'task') => ({ id, name, kind, tasks: Array.from({ length: n }, (_, i) => ({ id: id + 't' + i, title: (i % 3 === 0 ? long : name + ' ' + i), done: false, createdAt: i + 1 })) });
  fs.writeFileSync(path.join(dir, 'planner-data.json'), JSON.stringify({
    version: 1, theme: 'light', activeListId: 'A',
    lists: [list('A', 'Alpha', 1), list('B', 'Bravo', 7), list('C', 'Charlie', 1), list('D', 'Delta', 3), list('E', 'Echo', 5), list('R', 'Reminders', 3, 'reminder')],
    meta: { appVersion: '0.9.2' },
  }));
  fs.writeFileSync(path.join(dir, 'window-state.json'), JSON.stringify({ width: 1240, height: 1500 }));

  const app = await electron.launch({
    executablePath: require('electron'),
    args: ['--no-sandbox', path.join(__dirname, '..', '..')],
    env: { ...process.env, PLANNER_DATA_DIR: dir },
  });
  const win = await app.firstWindow();
  const errors = [];
  win.on('pageerror', e => errors.push(e.message));
  await win.waitForSelector('.panel .task');
  await win.waitForTimeout(900);

  const names = () => win.$$eval('#board > .panel .panel-name', l => l.map(e => e.textContent));
  const saved = () => JSON.parse(fs.readFileSync(path.join(dir, 'planner-data.json'), 'utf8'));
  // Every list and the + tile: inside the board's width, none overlapping.
  const checkLayout = async label => {
    const res = await win.evaluate(() => {
      const board = document.getElementById('board'), br = board.getBoundingClientRect();
      const els = [...board.children].filter(e => e.matches('.panel, .add-panel') && getComputedStyle(e).display !== 'none');
      const rects = els.map(e => ({ n: e.querySelector('.panel-name')?.textContent || e.className, l: e.offsetLeft, t: e.offsetTop, r: e.offsetLeft + e.offsetWidth, b: e.offsetTop + e.offsetHeight }));
      const bad = [];
      for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i], c = rects[j];
        if (a.l < c.r - 1 && c.l < a.r - 1 && a.t < c.b - 1 && c.t < a.b - 1) bad.push('overlap ' + a.n + ' / ' + c.n);
      }
      const masonry = board.classList.contains('masonry');
      if (masonry) rects.forEach(a => { if (a.r > board.clientWidth + 1 || a.l < 0) bad.push('outside ' + a.n); });
      if (document.querySelector('.panel-ghost')) bad.push('ghost left behind');
      return { bad, masonry, rects: rects.map(a => a.n + '@' + a.l + ',' + a.t) };
    });
    assert.deepEqual(res.bad, [], label + ': ' + res.bad.join('; ') + ' ' + res.rects.join(' '));
    return res;
  };
  // Grab a list by its head and drag it; the lifted copy must stay under the pointer.
  const dragList = async (name, to, label, via) => {
    const head = await win.locator('#board > .panel', { hasText: name }).first().locator('.panel-head').boundingBox();
    const g = { x: head.x + head.width - 60, y: head.y + head.height / 2 };
    await win.mouse.move(g.x, g.y); await win.mouse.down();
    await win.mouse.move(g.x + 40, g.y + 60, { steps: 10 });
    if (via) await win.mouse.move(via.x, via.y, { steps: 20 });
    await win.mouse.move(to.x, to.y, { steps: 25 });
    await win.waitForTimeout(500);
    const gr = await win.locator('.panel-ghost').boundingBox();
    assert.ok(gr, label + ': no lifted copy');
    const offX = to.x - gr.x, offY = to.y - gr.y;
    assert.ok(Math.abs(offX - (g.x - head.x)) < 30 && Math.abs(offY - (g.y - head.y)) < 30, `${label}: copy not under pointer (${offX},${offY})`);
    await shot(win, label);
    await win.mouse.up();
    await win.waitForTimeout(1600);
    await checkLayout(label);
  };
  const centre = async sel => { const b = await win.locator(sel).first().boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2, b }; };

  let L = await checkLayout('start');
  assert.ok(L.masonry, 'tall window uses columns');
  await shot(win, 'start');

  // 1. List drags: onto the top half of another list, the bottom half, and into another column.
  const bravo = await centre('#board > .panel:has-text("Bravo")');
  await dragList('Echo', { x: bravo.x, y: bravo.b.y + 40 }, 'list-above');
  assert.deepEqual((await names()).slice(0, 3), ['Alpha', 'Echo', 'Bravo'], 'Echo goes before Bravo');
  const alpha = await centre('#board > .panel:has-text("Alpha")');
  await dragList('Delta', { x: alpha.x, y: alpha.b.y + 20 }, 'list-top');
  assert.equal((await names())[0], 'Delta');
  // Taken away and brought back to its own spot: everything ends up where it was.
  const spots = () => win.$$eval('#board > .panel', l => l.map(e => e.querySelector('.panel-name').textContent + '@' + e.offsetLeft + ',' + e.offsetTop).sort().join(' '));
  const before = await spots();
  const chh = await win.locator('#board > .panel:has-text("Charlie") .panel-head').boundingBox();
  await dragList('Charlie', { x: chh.x + chh.width - 55, y: chh.y + chh.height / 2 + 5 }, 'list-home', { x: chh.x + chh.width - 60, y: chh.y + 300 });
  assert.equal(await spots(), before);
  await win.waitForTimeout(600);
  assert.deepEqual(saved().lists.filter(l => l.kind === 'task').map(l => l.name), await names(), 'saved order matches');

  // 1b. You decide the stacking: put a list under another list in any column, and it stays there.
  const colOf = async name => win.locator('#board > .panel', { hasText: name }).first().evaluate(e => e.offsetLeft);
  const under = async (name, target) => {
    const t = await win.locator('#board > .panel', { hasText: target }).first().boundingBox();
    await dragList(name, { x: t.x + t.width - 60, y: t.y + t.height + 20 }, 'under-' + name, { x: t.x + t.width - 60, y: t.y + t.height + 120 });
    assert.equal(await colOf(name), await colOf(target), name + ' sits in ' + target + "'s column");
    const nt = await win.locator('#board > .panel', { hasText: name }).first().boundingBox();
    assert.ok(nt.y > t.y + t.height - 5, name + ' sits below ' + target);
  };
  const first = (await names())[0], firstCol = await colOf(first);
  let third = null;
  for (const nm of (await names()).slice(1)) if (await colOf(nm) !== firstCol) { third = nm; break; }
  const thirdStart = await colOf(third);
  await under(third, first);
  const placedLeft = await colOf(third);
  // Lists growing elsewhere don't move it.
  const fb = win.locator('#board > .panel', { hasText: first }).first().locator('.composer input');
  for (const t of ['grow 1', 'grow 2', 'grow 3', 'grow 4']) { await fb.fill(t); await fb.press('Enter'); await win.waitForTimeout(80); }
  await win.waitForTimeout(800);
  assert.equal(await colOf(third), placedLeft, 'placed list stays in its column');
  await checkLayout('placed-grow');
  await win.waitForTimeout(600);
  const savedCols = saved().lists.filter(l => l.kind === 'task').map(l => l.col);
  assert.ok(savedCols.every(c => Number.isInteger(c)), 'columns saved: ' + savedCols);
  // Ctrl+Z puts it back where it was.
  await win.click('#pageTitle'); await win.keyboard.press('Control+z'); await win.waitForTimeout(1200);
  await checkLayout('placed-undo');
  assert.equal(await colOf(third), thirdStart, 'undo returns it to its column');
  // Again, and across page switches it holds.
  await under(third, first);
  await win.click('.nav-item[data-page="notes"]'); await win.waitForTimeout(800);
  await win.click('.nav-item[data-page="tasks"]'); await win.waitForTimeout(1000);
  assert.equal(await colOf(third), placedLeft, 'placement holds across pages');
  await shot(win, 'placed');

  // 2. Scrolled board: drag still tracks the pointer.
  await win.evaluate(() => { document.getElementById('board').scrollTop = 200; });
  await win.waitForTimeout(200);
  // Into the top of the third column, which may be empty.
  const bb = await win.locator('#board').boundingBox();
  const col3x = bb.x + 32 + 2 * (360 + 16) + 60;
  await dragList('Bravo', { x: col3x, y: bb.y + 40 }, 'list-scrolled');
  const bravoNow = await win.locator('#board > .panel', { hasText: 'Bravo' }).first().evaluate(e => e.offsetLeft);
  assert.equal(bravoNow, 32 + 2 * (360 + 16), 'Bravo dropped into the third column');
  await win.evaluate(() => { document.getElementById('board').scrollTop = 0; });

  // 3. Task drags: within a list, and across to a list in another column. No list hops columns meanwhile.
  const lefts = () => win.$$eval('#board > .panel', l => l.map(e => (e.dataset.list) + ':' + e.offsetLeft).sort().join(' '));
  const leftsBefore = await lefts();
  const t1 = await win.locator('.task', { hasText: 'Echo 1' }).boundingBox();
  const t2 = await win.locator('.panel:has-text("Bravo") .task').first().boundingBox();
  await win.mouse.move(t1.x + 60, t1.y + t1.height / 2); await win.mouse.down();
  await win.mouse.move(t1.x + 70, t1.y + 30, { steps: 5 });
  await win.mouse.move(t2.x + 60, t2.y + 6, { steps: 25 });
  await win.waitForTimeout(400); await shot(win, 'task-across');
  assert.equal(await lefts(), leftsBefore, 'lists stay in their columns during a task drag');
  await win.mouse.up(); await win.waitForTimeout(1500);
  assert.ok((await win.locator('.panel:has-text("Bravo") .title').allTextContents()).includes('Echo 1'), 'task moved across columns');
  await checkLayout('task-across');
  assert.equal(await lefts(), leftsBefore, 'lists stay in their columns after a task drag');
  // Ctrl+Z
  await win.click('#pageTitle'); await win.keyboard.press('Control+z'); await win.waitForTimeout(1000);
  assert.ok(!(await win.locator('.panel:has-text("Bravo") .title').allTextContents()).includes('Echo 1'), 'undo task move');
  await checkLayout('task-undo');

  // 4. Bin: a list, then Ctrl+Z brings it back.
  const binDrop = async (startBox, label, dx = 40) => {
    await win.mouse.move(startBox.x + dx, startBox.y + 14); await win.mouse.down();
    await win.mouse.move(startBox.x + dx + 40, startBox.y + 90, { steps: 10 });
    await win.waitForTimeout(400);
    const bin = await centre('#bin');
    await win.mouse.move(bin.x, bin.y, { steps: 25 }); await win.waitForTimeout(500);
    await shot(win, label + '-over');
    await win.mouse.up(); await win.waitForTimeout(1800);
    await checkLayout(label);
  };
  const count = (await names()).length;
  await binDrop(await win.locator('#board > .panel:has-text("Charlie") .panel-head').boundingBox(), 'bin-list', 300);
  assert.equal((await names()).length, count - 1, 'list binned');
  await win.click('#pageTitle'); await win.keyboard.press('Control+z'); await win.waitForTimeout(1200);
  assert.equal((await names()).length, count, 'list restored');
  await checkLayout('bin-undo');
  await binDrop(await win.locator('.task', { hasText: 'Delta 1' }).boundingBox(), 'bin-task');
  assert.equal(await win.locator('.task', { hasText: 'Delta 1' }).count(), 0, 'task binned');

  // 5. Task onto the Reminders icon: it converts; then the Reminders page uses columns too.
  const tb = await win.locator('.task', { hasText: 'Bravo 1' }).boundingBox();
  const nav = await centre('.nav-item[data-page="reminders"]');
  await win.mouse.move(tb.x + 60, tb.y + 14); await win.mouse.down();
  await win.mouse.move(tb.x + 140, tb.y + 90, { steps: 10 });
  await win.mouse.move(nav.x, nav.y, { steps: 30 }); await win.waitForTimeout(300);
  await win.mouse.up(); await win.waitForTimeout(1600);
  await checkLayout('converted');
  await win.click('.nav-item[data-page="reminders"]'); await win.waitForTimeout(1200);
  assert.ok((await names()).includes('Converted tasks'), 'converted list on Reminders');
  await checkLayout('reminders-page');
  await shot(win, 'reminders');
  const rem = await centre('#board > .panel:has-text("Reminders")');
  await dragList('Converted tasks', { x: rem.x, y: rem.b.y + 30 }, 'reminders-list-drag');
  assert.equal((await names())[0], 'Converted tasks');

  // 6. Every page, and back.
  for (const pg of ['notes', 'done', 'settings', 'tasks', 'reminders', 'tasks']) {
    await win.click(`.nav-item[data-page="${pg}"]`); await win.waitForTimeout(900);
  }
  await checkLayout('pages');
  await shot(win, 'pages');

  // 7. Zoom in and out: the columns re-fit.
  await win.mouse.move(600, 700);
  for (const dy of [-100, -100, -100]) { await win.keyboard.down('Control'); await win.mouse.wheel(0, dy); await win.keyboard.up('Control'); await win.waitForTimeout(150); }
  await win.waitForTimeout(1200);
  await checkLayout('zoom-in'); await shot(win, 'zoom-in');
  const zr = await centre('#board > .panel:has-text("Alpha")');
  await dragList('Echo', { x: zr.x, y: zr.b.y + 30 }, 'zoom-drag');
  for (const dy of [100, 100, 100, 100, 100, 100]) { await win.keyboard.down('Control'); await win.mouse.wheel(0, dy); await win.keyboard.up('Control'); await win.waitForTimeout(150); }
  await win.waitForTimeout(1200);
  await checkLayout('zoom-out'); await shot(win, 'zoom-out');
  await win.keyboard.down('Control'); await win.mouse.wheel(0, -300); await win.keyboard.up('Control'); await win.waitForTimeout(1000);

  // 8. Compact and back.
  await win.click('#sizeBtn'); await win.waitForTimeout(1500);
  L = await checkLayout('compact');
  assert.ok(!L.masonry, 'compact view has no columns');
  await shot(win, 'compact');
  await win.click('#sizeBtn'); await win.waitForTimeout(1500);
  L = await checkLayout('full-again');
  await shot(win, 'full-again');

  // 9. Wide window: one row; then tall again.
  const setSize = (w, h) => app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setSize(w, h), [w, h]);
  await setSize(1800, 900); await win.waitForTimeout(1200);
  L = await checkLayout('wide');
  assert.ok(!L.masonry, 'wide window is a row');
  const wa = await centre('#board > .panel:has-text("Alpha")');
  await dragList('Charlie', { x: wa.b.x + 30, y: wa.y }, 'wide-drag');
  await shot(win, 'wide');
  await setSize(1100, 1500); await win.waitForTimeout(1200);
  L = await checkLayout('tall-again');
  assert.ok(L.masonry, 'tall again uses columns');
  // New list in columns.
  await win.click('#addPanel'); await win.waitForTimeout(500);
  await win.keyboard.type('Foxtrot'); await win.keyboard.press('Enter'); await win.waitForTimeout(800);
  await checkLayout('new-list');
  await shot(win, 'end');

  assert.deepEqual(errors, [], 'page errors');
  await app.close();
  console.log('columns e2e ok');
})().catch(e => { console.error(e); process.exit(1); });
