'use strict';

const { contextBridge, ipcRenderer, webFrame } = require('electron');

contextBridge.exposeInMainWorld('plannerDesktop', {
  load: () => ipcRenderer.sendSync('planner:load'),
  save: data => ipcRenderer.invoke('planner:save', data),
  info: () => ipcRenderer.invoke('planner:info'),
  openDataFolder: () => ipcRenderer.invoke('planner:open-data-folder'),
  checkForUpdates: () => ipcRenderer.invoke('planner:check-updates'),
  installUpdate: () => ipcRenderer.invoke('planner:install-update'),
  setCompact: compact => ipcRenderer.invoke('planner:set-compact', compact),
  setZoom: factor => webFrame.setZoomFactor(factor),
  onUpdateStatus: fn => ipcRenderer.on('planner:update-status', (_e, s) => fn(s)),
});
