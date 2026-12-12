const { contextBridge, ipcRenderer } = require('electron');
const send = (ch) => (...a) => ipcRenderer.send(ch, ...a);
const on = (ch) => (fn) => ipcRenderer.on(ch, (_e, ...a) => fn(...a));
contextBridge.exposeInMainWorld('bill', {
  newTab: send('new-tab'), closeTab: send('close-tab'), switchTab: send('switch-tab'), moveTab: send('move-tab'),
  tabMenu: send('tab-menu'), toggleMute: send('toggle-mute'), reopenTab: send('reopen-tab'),
  navigate: send('navigate'), back: send('back'), forward: send('forward'), reload: send('reload'), home: send('home'),
  newWindow: send('new-window'), privateWindow: send('private-window'),
  setTop: send('set-top'), zoom: send('zoom'), print: send('print'), fullscreen: send('fullscreen'), devtools: send('devtools'),
  find: send('find'), stopFind: send('stop-find'),
  toggleBookmark: send('toggle-bookmark'), bookmarkMenu: send('bookmark-menu'),
  downloadAction: send('download-action'),
  overlay: (open, sharp) => ipcRenderer.invoke('overlay', open, sharp),
  setSetting: send('set-setting'),
  clearData: () => ipcRenderer.invoke('clear-data'),
  version: () => ipcRenderer.invoke('version'),
  platform: process.platform,
  onState: on('state'), onFocusAddress: on('focus-address'), onFindOpen: on('find-open'), onFindNext: on('find-next'),
  onFound: on('found'), onOpenPanel: on('open-panel'), onDownloadStarted: on('download-started')
});
