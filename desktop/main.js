// Bill Browser — privacy-first browser on the Chromium engine.
// SPDX-License-Identifier: MIT
const { app, BrowserWindow, WebContentsView, ipcMain, session, Menu, shell, nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs');
const fetch = require('cross-fetch');
const { ElectronBlocker } = require('@ghostery/adblocker-electron');

// ---------- Settings ----------
const SETTINGS_FILE = () => path.join(app.getPath('userData'), 'settings.json');
const DEFAULTS = {
  blockAds: true,          // ads + trackers + fingerprinters (Ghostery engine)
  httpsOnly: true,         // upgrade http:// to https://
  stripTracking: true,     // remove utm_, fbclid, gclid… from links
  gpc: true,               // send Global Privacy Control + Do Not Track
  blockThirdPartyCookies: true,
  trimReferrer: true,      // cross-site Referer reduced to origin
  clearOnExit: false,      // wipe cookies/cache when quitting
  search: 'duckduckgo'
};
let settings = { ...DEFAULTS };
try { settings = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(SETTINGS_FILE(), 'utf8')) }; } catch {}
const saveSettings = () => fs.writeFileSync(SETTINGS_FILE(), JSON.stringify(settings, null, 2));

const SEARCH = {
  duckduckgo: 'https://duckduckgo.com/?q=',
  brave: 'https://search.brave.com/search?q=',
  startpage: 'https://www.startpage.com/do/search?q=',
  google: 'https://www.google.com/search?q='
};

const TRACKING_PARAMS = /^(utm_[a-z]+|fbclid|gclid|dclid|gbraid|wbraid|msclkid|mc_eid|mc_cid|igshid|yclid|_hsenc|_hsmi|ref_src|ref_url|si|spm|vero_id|oly_[a-z]+|rb_clickid|s_cid|twclid|ttclid|li_fat_id)$/i;

function cleanUrl(raw) {
  try {
    const u = new URL(raw);
    if (settings.stripTracking) {
      for (const k of [...u.searchParams.keys()]) if (TRACKING_PARAMS.test(k)) u.searchParams.delete(k);
    }
    if (settings.httpsOnly && u.protocol === 'http:' && !/^(localhost|127\.|10\.|192\.168\.|\[::1\])/.test(u.hostname)) {
      u.protocol = 'https:';
    }
    return u.toString();
  } catch { return raw; }
}

const siteOf = (host) => host.split('.').slice(-2).join('.');

// Generic Chrome user agent: no "Electron"/app tokens that make you easier to fingerprint.
const UA = (() => {
  const chrome = process.versions.chrome.split('.')[0] + '.0.0.0';
  const os = process.platform === 'darwin' ? 'Macintosh; Intel Mac OS X 10_15_7'
    : process.platform === 'win32' ? 'Windows NT 10.0; Win64; x64' : 'X11; Linux x86_64';
  return `Mozilla/5.0 (${os}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chrome} Safari/537.36`;
})();

// ---------- Privacy layer per session ----------
let blocker = null;
const blockedPerTab = new Map(); // webContentsId -> count
let totalBlocked = 0;

async function loadBlocker() {
  // Full lists: ads + trackers + fingerprinters + annoyances (cookie banners, popups).
  const cache = path.join(app.getPath('userData'), 'shield-full.bin');
  blocker = await ElectronBlocker.fromPrebuiltFull(fetch, {
    path: cache,
    read: fs.promises.readFile,
    write: fs.promises.writeFile
  });
  blocker.on('request-blocked', (req) => {
    totalBlocked++;
    if (req.tabId !== undefined) blockedPerTab.set(req.tabId, (blockedPerTab.get(req.tabId) || 0) + 1);
    scheduleUiUpdate();
  });
}

const hardened = new WeakSet();
function hardenSession(ses) {
  if (hardened.has(ses)) return;
  hardened.add(ses);
  ses.setUserAgent(UA);
  if (blocker && settings.blockAds) blocker.enableBlockingInSession(ses);
  installRules(ses);
  // Deny sensitive permissions by default (camera, mic, location, notifications…).
  ses.setPermissionRequestHandler((wc, permission, cb) => {
    cb(['fullscreen', 'clipboard-sanitized-write', 'pointerLock'].includes(permission));
  });
  ses.setPermissionCheckHandler((wc, permission) =>
    ['fullscreen', 'clipboard-sanitized-write'].includes(permission));
}

// Electron allows one listener per webRequest event, so Bill's rules wrap the blocker's.
function installRules(ses) {
  const topSite = (details) => {
    try {
      const wc = details.webContents;
      return wc ? siteOf(new URL(wc.getURL()).hostname) : null;
    } catch { return null; }
  };

  // One listener per event in Electron: wrap the blocker's handlers with Bill's own rules.
  ses.webRequest.onBeforeRequest((details, callback) => {
    if (details.resourceType === 'mainFrame') {
      const cleaned = cleanUrl(details.url);
      if (cleaned !== details.url) return callback({ redirectURL: cleaned });
    }
    if (blocker && settings.blockAds) return blocker.onBeforeRequest(details, callback);
    callback({});
  });

  ses.webRequest.onBeforeSendHeaders((details, callback) => {
    const h = details.requestHeaders;
    if (settings.gpc) { h['Sec-GPC'] = '1'; h['DNT'] = '1'; }
    let reqSite = null;
    try { reqSite = siteOf(new URL(details.url).hostname); } catch {}
    const top = topSite(details);
    const thirdParty = top && reqSite && top !== reqSite;
    if (thirdParty && settings.blockThirdPartyCookies) delete h['Cookie'];
    if (thirdParty && settings.trimReferrer && h['Referer']) {
      try { h['Referer'] = new URL(h['Referer']).origin + '/'; } catch {}
    }
    callback({ requestHeaders: h });
  });

  ses.webRequest.onHeadersReceived((details, callback) => {
    const done = (resp = {}) => {
      const headers = resp.responseHeaders || details.responseHeaders;
      let reqSite = null;
      try { reqSite = siteOf(new URL(details.url).hostname); } catch {}
      const top = topSite(details);
      if (settings.blockThirdPartyCookies && top && reqSite && top !== reqSite && headers) {
        for (const k of Object.keys(headers)) if (k.toLowerCase() === 'set-cookie') delete headers[k];
      }
      callback({ ...resp, responseHeaders: headers });
    };
    if (blocker && settings.blockAds) return blocker.onHeadersReceived(details, done);
    done();
  });
}

// ---------- Windows & tabs ----------
const TOP = 92; // height of the glass toolbar
const windows = new Set();

function createWindow({ privateMode = false } = {}) {
  const win = new BrowserWindow({
    width: 1280, height: 820, minWidth: 640, minHeight: 420,
    title: privateMode ? 'Bill Browser — Private' : 'Bill Browser',
    backgroundColor: '#00000000',
    transparent: process.platform === 'darwin',
    vibrancy: process.platform === 'darwin' ? 'under-window' : undefined,
    backgroundMaterial: process.platform === 'win32' ? 'acrylic' : undefined,
    titleBarStyle: 'hidden',
    titleBarOverlay: process.platform === 'darwin' ? undefined
      : { color: '#00000000', symbolColor: '#ffffff', height: 40 },
    trafficLightPosition: { x: 14, y: 14 },
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'ui', 'preload.js'), contextIsolation: true }
  });

  const state = {
    win, privateMode, tabs: [], active: null,
    ses: privateMode ? session.fromPartition(`private-${Date.now()}`) : session.fromPartition('persist:bill')
  };
  win.bill = state;
  hardenSession(state.ses);
  windows.add(state);

  win.loadFile(path.join(__dirname, 'ui', 'index.html'), { query: { private: privateMode ? '1' : '0' } });
  win.webContents.once('did-finish-load', () => newTab(state));
  win.on('resize', () => layout(state));
  win.on('closed', () => {
    windows.delete(state);
    if (privateMode) state.ses.clearStorageData().catch(() => {});
  });
  return state;
}

function layout(state) {
  const [w, h] = state.win.getContentSize();
  for (const t of state.tabs) {
    t.view.setBounds({ x: 0, y: TOP, width: w, height: Math.max(0, h - TOP) });
    t.view.setVisible(t === state.active);
  }
}

let uiTimer = null;
function scheduleUiUpdate() {
  if (uiTimer) return;
  uiTimer = setTimeout(() => { uiTimer = null; for (const s of windows) sendState(s); }, 120);
}

function sendState(state) {
  if (state.win.isDestroyed()) return;
  state.win.webContents.send('state', {
    private: state.privateMode,
    settings,
    totalBlocked,
    active: state.active?.id ?? null,
    tabs: state.tabs.map((t) => {
      const wc = t.view.webContents;
      const url = wc.getURL();
      return {
        id: t.id,
        title: wc.getTitle() || 'New Tab',
        url: url.startsWith('file:') ? '' : url,
        favicon: t.favicon || null,
        loading: wc.isLoading(),
        canBack: wc.navigationHistory.canGoBack(),
        canForward: wc.navigationHistory.canGoForward(),
        secure: url.startsWith('https:'),
        blocked: blockedPerTab.get(wc.id) || 0
      };
    })
  });
}

let nextId = 1;
function newTab(state, url) {
  const view = new WebContentsView({
    webPreferences: { session: state.ses, contextIsolation: true, sandbox: true, safeDialogs: true }
  });
  view.setBackgroundColor('#0b0820');
  const tab = { id: nextId++, view, favicon: null };
  state.tabs.push(tab);
  state.win.contentView.addChildView(view);
  const wc = view.webContents;
  wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp'); // no local IP leaks via WebRTC
  // Links that open new tabs become Bill tabs; empty/blank popups (a common ad trick) are blocked.
  wc.setWindowOpenHandler(({ url: u, disposition }) => {
    if (!u || u === 'about:blank' || !/^https?:/i.test(u)) return { action: 'deny' };
    if (disposition === 'background-tab') {
      const keep = state.active;
      newTab(state, u);
      activate(state, keep);
    } else newTab(state, u);
    return { action: 'deny' };
  });
  for (const ev of ['did-start-loading', 'did-stop-loading', 'page-title-updated', 'did-navigate', 'did-navigate-in-page']) {
    wc.on(ev, () => scheduleUiUpdate());
  }
  wc.on('did-start-navigation', (e) => { if (e.isMainFrame && !e.isSameDocument) blockedPerTab.set(wc.id, 0); });
  wc.on('page-favicon-updated', (_e, icons) => { tab.favicon = icons[0]; scheduleUiUpdate(); });
  wc.on('before-input-event', (e, input) => handleShortcut(state, e, input));
  if (url) wc.loadURL(toUrl(url)); else wc.loadFile(path.join(__dirname, 'ui', 'newtab.html'));
  activate(state, tab);
  return tab;
}

function activate(state, tab) {
  state.active = tab;
  layout(state);
  sendState(state);
}

function closeTab(state, id) {
  const i = state.tabs.findIndex((t) => t.id === id);
  if (i < 0) return;
  const [tab] = state.tabs.splice(i, 1);
  state.win.contentView.removeChildView(tab.view);
  blockedPerTab.delete(tab.view.webContents.id);
  tab.view.webContents.close();
  if (!state.tabs.length) return state.win.close();
  if (state.active === tab) activate(state, state.tabs[Math.min(i, state.tabs.length - 1)]);
  else sendState(state);
}

function toUrl(input) {
  const text = input.trim();
  if (/^[a-z]+:\/\//i.test(text) || text.startsWith('about:')) return cleanUrl(text);
  if (/^[^\s]+\.[a-z]{2,}(\/.*)?$/i.test(text) || /^localhost(:\d+)?/.test(text)) return cleanUrl('https://' + text);
  return (SEARCH[settings.search] || SEARCH.duckduckgo) + encodeURIComponent(text);
}

function handleShortcut(state, e, input) {
  if (input.type !== 'keyDown') return;
  const mod = process.platform === 'darwin' ? input.meta : input.control;
  const k = input.key.toLowerCase();
  const act = (fn) => { e.preventDefault(); fn(); };
  if (mod && k === 't') act(() => newTab(state));
  else if (mod && k === 'w') act(() => state.active && closeTab(state, state.active.id));
  else if (mod && k === 'l') act(() => { state.win.webContents.focus(); state.win.webContents.send('focus-address'); });
  else if (mod && k === 'r') act(() => state.active?.view.webContents.reload());
  else if (mod && input.shift && k === 'n') act(() => createWindow({ privateMode: true }));
  else if (mod && k === 'tab') act(() => {
    const i = state.tabs.indexOf(state.active);
    activate(state, state.tabs[(i + (input.shift ? -1 : 1) + state.tabs.length) % state.tabs.length]);
  });
  else if (input.alt && k === 'arrowleft') act(() => state.active?.view.webContents.navigationHistory.goBack());
  else if (input.alt && k === 'arrowright') act(() => state.active?.view.webContents.navigationHistory.goForward());
}

// ---------- IPC from the glass UI ----------
const stateOf = (e) => BrowserWindow.fromWebContents(e.sender)?.bill;
ipcMain.on('new-tab', (e, url) => { const s = stateOf(e); s && newTab(s, url); });
ipcMain.on('close-tab', (e, id) => { const s = stateOf(e); s && closeTab(s, id); });
ipcMain.on('switch-tab', (e, id) => { const s = stateOf(e); const t = s?.tabs.find((x) => x.id === id); t && activate(s, t); });
ipcMain.on('navigate', (e, text) => { const s = stateOf(e); s?.active?.view.webContents.loadURL(toUrl(text)); s?.active?.view.webContents.focus(); });
ipcMain.on('back', (e) => stateOf(e)?.active?.view.webContents.navigationHistory.goBack());
ipcMain.on('forward', (e) => stateOf(e)?.active?.view.webContents.navigationHistory.goForward());
ipcMain.on('reload', (e) => { const wc = stateOf(e)?.active?.view.webContents; wc && (wc.isLoading() ? wc.stop() : wc.reload()); });
ipcMain.on('private-window', () => createWindow({ privateMode: true }));
ipcMain.handle('overlay', async (e, open) => {
  // Glass panels: snapshot the page so the UI can show it blurred behind the panel,
  // then hide the live page so the panel sits on top.
  const s = stateOf(e); if (!s?.active) return null;
  if (!open) { s.active.view.setVisible(true); return null; }
  let shot = null;
  try { shot = (await s.active.view.webContents.capturePage()).resize({ width: 640 }).toDataURL(); } catch {}
  s.active.view.setVisible(false);
  return shot;
});
ipcMain.on('set-setting', (e, key, value) => {
  if (!(key in DEFAULTS)) return;
  settings[key] = value;
  saveSettings();
  if (key === 'blockAds' && blocker) {
    for (const s of windows) {
      try {
        if (value && !blocker.isBlockingEnabled(s.ses)) blocker.enableBlockingInSession(s.ses);
        if (!value && blocker.isBlockingEnabled(s.ses)) blocker.disableBlockingInSession(s.ses);
      } catch {}
      installRules(s.ses); // put Bill's wrapping rules back on top
    }
  }
  scheduleUiUpdate();
});
ipcMain.handle('clear-data', async (e) => {
  const s = stateOf(e);
  await s?.ses.clearStorageData();
  await s?.ses.clearCache();
  return true;
});
ipcMain.handle('stats', () => ({ totalBlocked, settings }));

// ---------- App lifecycle ----------
app.commandLine.appendSwitch('disable-features', 'InterestFeedContentSuggestions,PrivacySandboxAdsAPIs,FledgeInterestGroups,BrowsingTopics,AttributionReportingCrossAppWeb');
app.commandLine.appendSwitch('enable-features', 'ReduceUserAgent');

app.whenReady().then(async () => {
  Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate([
    { role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }
  ]) : null);
  try { await loadBlocker(); } catch (err) { console.error('Ad blocker failed to load:', err); }
  createWindow();
  app.on('activate', () => { if (!windows.size) createWindow(); });
});

app.on('before-quit', async () => {
  if (settings.clearOnExit) {
    for (const s of windows) { try { await s.ses.clearStorageData(); await s.ses.clearCache(); } catch {} }
  }
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('web-contents-created', (_e, wc) => {
  // Never let pages open external apps silently.
  wc.on('will-navigate', (ev, url) => {
    if (!/^(https?|file|about|data|blob):/i.test(url)) { ev.preventDefault(); shell.openExternal(url).catch(() => {}); }
  });
});

// Developer test hook: BILL_TEST_URL opens a page, BILL_SHOT=<dir> saves UI + page screenshots.
if (process.env.BILL_SHOT) {
  app.whenReady().then(() => setTimeout(async () => {
    const s = [...windows][0];
    if (process.env.BILL_TEST_URL) s.active.view.webContents.loadURL(toUrl(process.env.BILL_TEST_URL));
    setTimeout(async () => {
      sendState(s);
      await new Promise((r) => setTimeout(r, 800));
      fs.writeFileSync(path.join(process.env.BILL_SHOT, 'ui.png'), (await s.win.webContents.capturePage()).toPNG());
      fs.writeFileSync(path.join(process.env.BILL_SHOT, 'page.png'), (await s.active.view.webContents.capturePage()).toPNG());
      console.log('BLOCKED', blockedPerTab.get(s.active.view.webContents.id) || 0, 'TOTAL', totalBlocked);
      app.quit();
    }, process.env.BILL_TEST_URL ? 9000 : 3000);
  }, 2500));
}
