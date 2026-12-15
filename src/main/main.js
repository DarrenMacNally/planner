'use strict';

const { app, BrowserWindow, ipcMain, shell, nativeTheme } = require('electron');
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

  function createWindow() {
    const dark = store.data.theme ? store.data.theme === 'dark' : nativeTheme.shouldUseDarkColors;
    win = new BrowserWindow({
      width: 460,
      height: 820,
      minWidth: 340,
      minHeight: 480,
      title: 'Planner',
      show: false,
      backgroundColor: dark ? '#12151c' : '#f6f7fa',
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
    win.once('ready-to-show', () => win.show());
    // Links open in the normal browser, never inside the app.
    win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
    win.webContents.on('will-navigate', e => e.preventDefault());
    win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
    win.on('closed', () => { win = null; });
  }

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
