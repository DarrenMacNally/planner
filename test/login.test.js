'use strict';
const test = require('node:test');
const assert = require('assert');
const { launchAtLogin } = require('../src/main/login');

const fakeApp = (packaged = true) => {
  let on = false;
  return {
    isPackaged: packaged,
    calls: 0,
    setLoginItemSettings(s) { this.calls++; on = s.openAtLogin; },
    getLoginItemSettings() { return { openAtLogin: on }; },
  };
};

test('reads and sets the login item on Windows and macOS', () => {
  for (const platform of ['win32', 'darwin']) {
    const app = fakeApp();
    assert.equal(launchAtLogin(app, platform), false);
    assert.equal(launchAtLogin(app, platform, true), true);
    assert.equal(launchAtLogin(app, platform), true);
    assert.equal(launchAtLogin(app, platform, false), false);
    assert.equal(app.calls, 2);
  }
});

test('not offered on Linux or in a development run', () => {
  const app = fakeApp();
  assert.equal(launchAtLogin(app, 'linux', true), null);
  assert.equal(launchAtLogin(fakeApp(false), 'win32', true), null);
  assert.equal(app.calls, 0);
});
