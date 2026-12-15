'use strict';

const { app, BrowserWindow, ipcMain, shell, nativeTheme, screen } = require('electron');
const fs = require('fs');
const path = require('path');
const log = require('electron-log/main');
const { Store } = require('./store');
const updates = require('./updates');

log.initialize();
log.transports.file.level = 'info';

// PLANNER_DATA_DIR lets tests (and power users) point the app at another folder.
if (process.env.PLANNER_DATA_DIR) app.setPath('userData', path.resolve(process.env.PLANNER_DATA_DIR));

// One window only: opening Planner again focuses the existing window.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let win = null;
  let store = null;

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
    clearInterval(resizeTimer);
    const start = Date.now();
    const ease = t => 1 - Math.pow(1 - t, 3);
    resizeTimer = setInterval(() => {
      if (!win || win.isDestroyed()) return clearInterval(resizeTimer);
      const t = Math.min(1, (Date.now() - start) / RESIZE_MS);
      win.setBounds({ x: from.x, y: from.y, height: from.height, width: Math.round(from.width + (toWidth - from.width) * ease(t)) });
      if (t === 1) clearInterval(resizeTimer);
    }, 1000 / 60);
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

  app.whenReady().then(() => {
    store = new Store(app.getPath('userData'), { appVersion: app.getVersion(), log });
    store.open();
    log.info(`[main] Planner ${app.getVersion()} started, data at ${store.file}`);
    createWindow();
    updates.init({ getWindow: () => win, store, log });
  });

  app.on('window-all-closed', () => app.quit());
}
