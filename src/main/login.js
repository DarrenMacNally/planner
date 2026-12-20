'use strict';
// "Launch app on startup": a login item on Windows and macOS. Returns whether it's on,
// or null where it isn't available (Linux, or a development run, which would register
// the bare Electron binary instead of Planner).
function launchAtLogin(app, platform, on) {
  if (!app.isPackaged || (platform !== 'win32' && platform !== 'darwin')) return null;
  if (typeof on === 'boolean') app.setLoginItemSettings({ openAtLogin: on });
  return !!app.getLoginItemSettings().openAtLogin;
}

module.exports = { launchAtLogin };
