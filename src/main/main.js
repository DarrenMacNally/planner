'use strict';

const { app, BrowserWindow, ipcMain, shell, nativeTheme, screen, protocol, net } = require('electron');
const { pathToFileURL } = require('url');
const fs = require('fs');
const path = require('path');
const log = require('electron-log/main');
const { Store } = require('./store');
const updates = require('./updates');
const { Images, usedImageIds } = require('./images');

log.initialize();
log.transports.file.level = 'info';

// PLANNER_DATA_DIR lets tests (and power users) point the app at another folder.
if (process.env.PLANNER_DATA_DIR) app.setPath('userData', path.resolve(process.env.PLANNER_DATA_DIR));

// Task pictures are served to the page as planner-img://img/<file>.
protocol.registerSchemesAsPrivileged([{ scheme: 'planner-img', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

// One window only: opening Planner again focuses the existing window.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let win = null;
  let store = null;
  let images = null;

  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });

  // Remember the window's size and position between launches.
  const boundsFile = () => path.join(app.getPath('userData'), 'window-state.json');
  function loadBounds() {
    try {
      const b = JSON.parse(fs.readFileSync(boundsFile(), 'utf8'));
      // Only reuse a position that is still on a connected screen.
      const visible = screen.getAllDisplays().some(d => {
        const a = d.workArea;
        return b.x < a.x + a.width - 80 && b.x + b.width > a.x + 80 && b.y >= a.y - 20 && b.y < a.y + a.height - 80;
      });
      return visible ? b : { width: b.width, height: b.height };
    } catch (e) { return { width: 1180, height: 780 }; }
  }
  function saveBounds() {
    if (!win || win.isDestroyed()) return;
    try { fs.writeFileSync(boundsFile(), JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() })); } catch (e) { /* not important */ }
  }

  function createWindow() {
    const dark = store.data.theme ? store.data.theme === 'dark' : nativeTheme.shouldUseDarkColors;
    const bounds = loadBounds();
    win = new BrowserWindow({
      width: 1180,
      height: 780,
      ...bounds,
      minWidth: 340,
      minHeight: 480,
      title: 'Planner',
      show: false,
      backgroundColor: dark ? '#0b0d12' : '#eef0f4',
      autoHideMenuBar: true,
      icon: path.join(__dirname, '..', 'renderer', 'icon.png'),
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
      },
    });
    win.setMenuBarVisibility(false);
    win.once('ready-to-show', () => { if (bounds.maximized) win.maximize(); win.show(); });
    win.on('close', saveBounds);
    // Links open in the normal browser, never inside the app.
    win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
    win.webContents.on('will-navigate', e => e.preventDefault());
    win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
    win.on('closed', () => { win = null; });
  }

  // ---- Compact / full toggle: animate the window to a narrow or wide size ----
  const COMPACT_WIDTH = 420;
  const RESIZE_MS = 320;
  let lastFullWidth = 1180;
  let resizeTimer = null;
  ipcMain.handle('planner:set-compact', (_e, compact) => {
    if (!win) return;
    if (win.isMaximized()) win.unmaximize();
    const from = win.getBounds();
    if (compact && from.width > COMPACT_WIDTH + 100) lastFullWidth = from.width;
    const area = screen.getDisplayMatching(from).workArea;
    const toWidth = compact ? COMPACT_WIDTH : Math.min(lastFullWidth, area.x + area.width - from.x);
    clearTimeout(resizeTimer);
    // The page lays itself out at the final width first, so while the window glides it
    // only uncovers or covers what's already drawn: no re-layout on every frame.
    win.webContents.send('planner:window-resize', 'start', { from: from.width, to: toWidth, compact: !!compact });
    const ease = t => 1 - Math.pow(1 - t, 3);
    let start = 0;
    const frame = () => {
      if (!win || win.isDestroyed()) return;
      const now = performance.now();
      if (!start) start = now;
      const t = Math.min(1, (now - start) / RESIZE_MS);
      const width = Math.round(from.width + (toWidth - from.width) * ease(t));
      if (width !== win.getBounds().width) win.setBounds({ x: from.x, y: from.y, height: from.height, width });
      if (t < 1) resizeTimer = setTimeout(frame, 1000 / 120);
      else win.webContents.send('planner:window-resize', 'end', { compact: !!compact });
    };
    resizeTimer = setTimeout(frame, 40);
  });

  // ---- Data IPC ----
  ipcMain.on('planner:load', e => { e.returnValue = store.data; });
  ipcMain.handle('planner:save', (_e, data) => store.save(data));
  ipcMain.handle('planner:info', () => ({
    version: app.getVersion(),
    dataFile: store.file,
    readOnly: store.readOnly,
  }));
  ipcMain.handle('planner:open-data-folder', () => shell.openPath(store.dir));
  ipcMain.handle('planner:image-save', (_e, { id, ext, bytes, thumb }) => images.save(id, ext, bytes, thumb));
  // The page sends every picture id it still needs (tasks plus anything Ctrl+Z could bring back).
  ipcMain.handle('planner:image-prune', (_e, keep) => {
    if (store.readOnly) return [];
    return images.prune([...(Array.isArray(keep) ? keep : []), ...usedImageIds(store.data)]);
  });

  app.whenReady().then(() => {
    store = new Store(app.getPath('userData'), { appVersion: app.getVersion(), log });
    store.open();
    images = new Images(app.getPath('userData'), { log });
    if (!store.readOnly) images.prune(usedImageIds(store.data));
    protocol.handle('planner-img', req => {
      const file = images.file(decodeURIComponent(new URL(req.url).pathname.slice(1)));
      if (!file || !fs.existsSync(file)) return new Response('', { status: 404 });
      return net.fetch(pathToFileURL(file).toString());
    });
    log.info(`[main] Planner ${app.getVersion()} started, data at ${store.file}`);
    createWindow();
    updates.init({ getWindow: () => win, store, log });
  });

  app.on('window-all-closed', () => app.quit());
}
