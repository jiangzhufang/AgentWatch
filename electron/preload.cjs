const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback) {
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('agentwatch', {
  getState: () => ipcRenderer.invoke('agentwatch:get-state'),
  setPaused: (paused) => ipcRenderer.invoke('agentwatch:set-paused', paused),
  saveSettings: (settings) => ipcRenderer.invoke('agentwatch:save-settings', settings),
  exportEvents: (format) => ipcRenderer.invoke('agentwatch:export-events', format),
  openLogs: () => ipcRenderer.invoke('agentwatch:open-logs'),
  testAlert: () => ipcRenderer.invoke('agentwatch:test-alert'),
  onEvent: (callback) => subscribe('agentwatch:event', callback),
  onState: (callback) => subscribe('agentwatch:state', callback),
  onSettings: (callback) => subscribe('agentwatch:settings', callback)
});
