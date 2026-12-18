'use strict';

// Automatic updates from GitHub Releases (configured under "publish" in package.json).
//
// On launch, and every few hours after, the app checks for a newer release and
// downloads it in the background. Settings > Check for updates does the same on
// demand and then offers "Restart to update". Otherwise a downloaded update
// installs the next time you close Planner. Your data file is backed up just before the update installs,
// and migrated (if the new version needs it) the first time the new version opens.

const { app, ipcMain, shell } = require('electron');
const { autoUpdater } = require('electron-updater');

const CHECK_EVERY_MS = 4 * 60 * 60 * 1000;
// A Mac can only install updates signed with a paid Apple Developer ID, which this app
// doesn't have yet. There, a new version is announced and the button opens its download.
const MANUAL = process.platform === 'darwin';
const RELEASES = 'https://github.com/DarrenMacNally/planner/releases/latest';

function init({ getWindow, store, log }) {
  const send = (status, extra = {}) => {
    const win = getWindow();
    if (win && !win.isDestroyed()) win.webContents.send('planner:update-status', { status, ...extra });
  };

  ipcMain.handle('planner:install-update', () => {
    if (MANUAL) { shell.openExternal(RELEASES); return; }
    store.backup(`before-update-from-${app.getVersion()}`);
    setImmediate(() => autoUpdater.quitAndInstall(true, true));
  });
  // Only packaged builds can update themselves.
  if (!app.isPackaged && !process.env.PLANNER_FORCE_UPDATES) {
    ipcMain.handle('planner:check-updates', () => { send('checking'); setTimeout(() => send('error'), 600); });
    return;
  }
  ipcMain.handle('planner:check-updates', () => check());

  autoUpdater.logger = log;
  autoUpdater.autoDownload = !MANUAL;
  autoUpdater.autoInstallOnAppQuit = !MANUAL;

  autoUpdater.on('checking-for-update', () => send('checking'));
  autoUpdater.on('update-available', info => send(MANUAL ? 'available' : 'downloading', { version: info.version }));
  autoUpdater.on('update-not-available', () => send('current'));
  autoUpdater.on('download-progress', p => send('downloading', { percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', info => {
    // Back up now too, in case the update installs on quit rather than via the button.
    store.backup(`before-update-to-${info.version}`);
    send('ready', { version: info.version });
  });
  autoUpdater.on('error', err => { log.warn('[updates] check failed', err && err.message); send('error'); });

  function check() {
    return autoUpdater.checkForUpdates().catch(err => log.warn('[updates] check failed', err && err.message));
  }

  check();
  setInterval(check, CHECK_EVERY_MS);
}

module.exports = { init };
