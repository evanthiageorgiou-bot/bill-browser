const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('bill', {
  newTab: (url) => ipcRenderer.send('new-tab', url),
  closeTab: (id) => ipcRenderer.send('close-tab', id),
  switchTab: (id) => ipcRenderer.send('switch-tab', id),
  navigate: (text) => ipcRenderer.send('navigate', text),
  back: () => ipcRenderer.send('back'),
  forward: () => ipcRenderer.send('forward'),
  reload: () => ipcRenderer.send('reload'),
  privateWindow: () => ipcRenderer.send('private-window'),
  overlay: (open) => ipcRenderer.invoke('overlay', open),
  setSetting: (k, v) => ipcRenderer.send('set-setting', k, v),
  clearData: () => ipcRenderer.invoke('clear-data'),
  platform: process.platform,
  onState: (fn) => ipcRenderer.on('state', (_e, s) => fn(s)),
  onFocusAddress: (fn) => ipcRenderer.on('focus-address', fn)
});
