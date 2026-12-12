// Bill Browser — privacy-first browser on the Chromium engine.
// SPDX-License-Identifier: MIT
const { app, BrowserWindow, WebContentsView, ipcMain, session, Menu, shell, nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs');
const fetch = require('cross-fetch');
const { ElectronBlocker } = require('@ghostery/adblocker-electron');
const { BraveShield } = require('./brave-shield');
const crypto = require('crypto');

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
  search: 'brave',
  fingerprint: true,       // Brave-style farbling of canvas, audio, WebGL and hardware hints
  showBookmarksBar: true
};
let settings = { ...DEFAULTS };
try { settings = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(SETTINGS_FILE(), 'utf8')) }; } catch {}
const saveSettings = () => fs.writeFileSync(SETTINGS_FILE(), JSON.stringify(settings, null, 2));

const BOOKMARKS_FILE = () => path.join(app.getPath('userData'), 'bookmarks.json');
let bookmarks = [];
try { bookmarks = JSON.parse(fs.readFileSync(BOOKMARKS_FILE(), 'utf8')); } catch {}
const saveBookmarks = () => fs.writeFileSync(BOOKMARKS_FILE(), JSON.stringify(bookmarks, null, 2));
const downloads = []; // { id, name, path, received, total, state }
let nextDownload = 1;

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
let blocker = null;      // Ghostery engine (fallback)
let brave = null;        // Brave's adblock-rust engine (preferred)
const SESSION_SECRET = crypto.randomBytes(16).toString('hex');
const countBlock = (wcId) => {
  totalBlocked++;
  if (wcId !== undefined) blockedPerTab.set(wcId, (blockedPerTab.get(wcId) || 0) + 1);
  scheduleUiUpdate();
};
const blockedPerTab = new Map(); // webContentsId -> count
let totalBlocked = 0;

async function loadBlocker() {
  if (BraveShield.available()) {
    try { brave = await BraveShield.load(app.getPath('userData')); return; }
    catch (err) { console.error('Brave engine failed, using Ghostery:', err.message); }
  }
  // Full lists: ads + trackers + fingerprinters + annoyances (cookie banners, popups).
  const cache = path.join(app.getPath('userData'), 'shield-full.bin');
  blocker = await ElectronBlocker.fromPrebuiltFull(fetch, {
    path: cache,
    read: fs.promises.readFile,
    write: fs.promises.writeFile
  });
  blocker.on('request-blocked', (req) => countBlock(req.tabId));
}

const hardened = new WeakSet();
function hardenSession(ses) {
  if (hardened.has(ses)) return;
  hardened.add(ses);
  ses.setUserAgent(UA);
  if (blocker && settings.blockAds) blocker.enableBlockingInSession(ses);
  installRules(ses);
  ses.registerPreloadScript({ type: 'frame', id: 'bill-shield', filePath: path.join(__dirname, 'ui', 'page-preload.js') });
  ses.on('will-download', (_e, item) => {
    const dir = app.getPath('downloads');
    let name = item.getFilename(), file = path.join(dir, name), n = 1;
    const ext = path.extname(name), base = path.basename(name, ext);
    while (fs.existsSync(file)) file = path.join(dir, `${base} (${n++})${ext}`);
    item.setSavePath(file);
    const d = { id: nextDownload++, name: path.basename(file), path: file, received: 0, total: item.getTotalBytes(), state: 'progressing' };
    downloads.unshift(d);
    item.on('updated', (_ev, st) => { d.received = item.getReceivedBytes(); d.total = item.getTotalBytes(); d.state = st === 'interrupted' ? 'interrupted' : 'progressing'; scheduleUiUpdate(); });
    item.once('done', (_ev, st) => { d.received = item.getReceivedBytes(); d.state = st; scheduleUiUpdate(); });
    d.cancel = () => item.cancel();
    for (const w of windows) w.win.webContents.send('download-started');
    scheduleUiUpdate();
  });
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
    if (brave && settings.blockAds) {
      let src; try { src = details.webContents?.getURL(); } catch {}
      const r = brave.check(details, src);
      if (r?.cancel) countBlock(details.webContents?.id);
      return callback(r || {});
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
    webPreferences: { preload: path.join(__dirname, 'ui', 'preload.js'), contextIsolation: true, backgroundThrottling: !process.env.BILL_SHOT }
  });

  const state = {
    win, privateMode, tabs: [], active: null, top: 92, fullscreen: false, closed: [],
    ses: privateMode ? session.fromPartition(`private-${Date.now()}`) : session.fromPartition('persist:bill')
  };
  win.bill = state;
  hardenSession(state.ses);
  windows.add(state);

  win.loadFile(path.join(__dirname, 'ui', 'index.html'), { query: { private: privateMode ? '1' : '0' } });
  win.webContents.once('did-finish-load', () => newTab(state));
  win.webContents.on('before-input-event', (e, input) => handleShortcut(state, e, input));
  win.on('enter-full-screen', () => { layout(state); sendState(state); });
  win.on('leave-full-screen', () => { layout(state); sendState(state); });
  win.on('resize', () => layout(state));
  win.on('closed', () => {
    windows.delete(state);
    if (privateMode) state.ses.clearStorageData().catch(() => {});
  });
  return state;
}

function layout(state) {
  const [w, h] = state.win.getContentSize();
  const top = state.fullscreen ? 0 : state.top;
  for (const t of state.tabs) {
    // Page floats as a rounded card inside the window (edge-to-edge in full screen).
    const m = state.fullscreen || state.win.isFullScreen() ? 0 : 8;
    t.view.setBounds({ x: m, y: top, width: Math.max(0, w - 2 * m), height: Math.max(0, h - top - m) });
    t.view.setBorderRadius?.(m ? 12 : 0);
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
  const t = state.active?.view.webContents;
  if (t) state.win.setTitle((t.getTitle() || 'New Tab') + (state.privateMode ? ' — Bill Browser Private' : ' — Bill Browser'));
  state.win.webContents.send('state', {
    private: state.privateMode,
    settings,
    totalBlocked,
    bookmarks,
    downloads: downloads.map(({ cancel, ...d }) => d),
    closedCount: state.closed.length,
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
        blocked: blockedPerTab.get(wc.id) || 0,
        zoom: Math.round(wc.getZoomFactor() * 100),
        audible: wc.isCurrentlyAudible(),
        muted: wc.isAudioMuted()
      };
    })
  });
}

let nextId = 1;
function newTab(state, url) {
  const view = new WebContentsView({
    webPreferences: { session: state.ses, contextIsolation: true, sandbox: true, safeDialogs: true }
  });
  view.setBackgroundColor('#16161f');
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
  wc.on('audio-state-changed', () => scheduleUiUpdate());
  wc.on('found-in-page', (_e, r) => state.win.webContents.send('found', { active: r.activeMatchOrdinal, matches: r.matches }));
  wc.on('enter-html-full-screen', () => { state.fullscreen = true; layout(state); });
  wc.on('leave-html-full-screen', () => { state.fullscreen = false; layout(state); });
  wc.on('context-menu', (_e, p) => pageMenu(state, wc, p));
  if (url) wc.loadURL(toUrl(url)); else wc.loadURL(toUrl('bill://newtab'));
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
  const was = tab.view.webContents.getURL();
  if (was && !was.startsWith('file:') && !state.privateMode) state.closed.push(was);
  state.win.contentView.removeChildView(tab.view);
  blockedPerTab.delete(tab.view.webContents.id);
  tab.view.webContents.close();
  if (!state.tabs.length) return state.win.close();
  if (state.active === tab) activate(state, state.tabs[Math.min(i, state.tabs.length - 1)]);
  else sendState(state);
}

function toUrl(input) {
  const text = input.trim();
  if (text.startsWith('?')) return (SEARCH[settings.search] || SEARCH.duckduckgo) + encodeURIComponent(text.slice(1).trim());
  if (text.startsWith('bill://newtab')) return require('url').pathToFileURL(path.join(__dirname, 'ui', 'newtab.html')).href + '?e=' + settings.search;
  if (/^[a-z]+:\/\//i.test(text) || text.startsWith('about:')) return cleanUrl(text);
  if (/^[^\s]+\.[a-z]{2,}(\/.*)?$/i.test(text) || /^localhost(:\d+)?/.test(text)) return cleanUrl('https://' + text);
  return (SEARCH[settings.search] || SEARCH.duckduckgo) + encodeURIComponent(text);
}

function zoom(wc, dir) {
  if (!wc) return;
  const steps = [.3, .5, .67, .8, .9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];
  const cur = wc.getZoomFactor();
  let i = 0;
  steps.forEach((z, j) => { if (Math.abs(z - cur) < Math.abs(steps[i] - cur)) i = j; });
  wc.setZoomFactor(dir === 0 ? 1 : steps[Math.max(0, Math.min(steps.length - 1, i + dir))]);
  scheduleUiUpdate();
}

function reopenClosed(state) { const u = state.closed.pop(); if (u) newTab(state, u); }

function toggleBookmark(url, title) {
  if (!url) return;
  const i = bookmarks.findIndex((b) => b.url === url);
  if (i >= 0) bookmarks.splice(i, 1); else bookmarks.push({ url, title: title || url });
  saveBookmarks(); scheduleUiUpdate();
}

function ui(state, msg, ...args) { state.win.webContents.focus(); state.win.webContents.send(msg, ...args); }

function handleShortcut(state, e, input) {
  if (input.type !== 'keyDown') return;
  const mod = process.platform === 'darwin' ? input.meta : input.control;
  const k = input.key.toLowerCase();
  const wc = state.active?.view.webContents;
  const act = (fn) => { e.preventDefault(); fn(); };
  if (mod && input.shift && k === 't') act(() => reopenClosed(state));
  else if (mod && input.shift && k === 'n') act(() => createWindow({ privateMode: true }));
  else if (mod && input.shift && k === 'b') act(() => { settings.showBookmarksBar = !settings.showBookmarksBar; saveSettings(); scheduleUiUpdate(); });
  else if (mod && input.shift && k === 'delete') act(() => ui(state, 'open-panel', 'menuPanel'));
  else if (mod && k === 't') act(() => newTab(state));
  else if (mod && k === 'n') act(() => createWindow());
  else if (mod && k === 'w') act(() => state.active && closeTab(state, state.active.id));
  else if ((mod && k === 'l') || k === 'f6') act(() => ui(state, 'focus-address'));
  else if (mod && k === 'k') act(() => ui(state, 'focus-address', '?'));
  else if (mod && k === 'f') act(() => ui(state, 'find-open'));
  else if (mod && k === 'g') act(() => ui(state, 'find-next', input.shift));
  else if (mod && k === 'd') act(() => toggleBookmark(wc?.getURL().startsWith('file:') ? '' : wc?.getURL(), wc?.getTitle()));
  else if (mod && k === 'j') act(() => ui(state, 'open-panel', 'dlPanel'));
  else if (mod && k === 'p') act(() => wc?.print());
  else if ((mod && k === 'r') || k === 'f5') act(() => (input.shift ? wc?.reloadIgnoringCache() : wc?.reload()));
  else if (mod && (k === '=' || k === '+')) act(() => zoom(wc, 1));
  else if (mod && k === '-') act(() => zoom(wc, -1));
  else if (mod && k === '0') act(() => zoom(wc, 0));
  else if (mod && /^[1-9]$/.test(k)) act(() => activate(state, k === '9' ? state.tabs.at(-1) : state.tabs[+k - 1] || state.active));
  else if (k === 'f11') act(() => state.win.setFullScreen(!state.win.isFullScreen()));
  else if (k === 'f12' || (mod && input.shift && k === 'i')) act(() => wc?.toggleDevTools());
  else if (k === 'escape' && wc?.isLoading()) wc.stop();
  else if (mod && k === 'tab') act(() => {
    const i = state.tabs.indexOf(state.active);
    activate(state, state.tabs[(i + (input.shift ? -1 : 1) + state.tabs.length) % state.tabs.length]);
  });
  else if (input.alt && k === 'arrowleft') act(() => wc?.navigationHistory.goBack());
  else if (input.alt && k === 'arrowright') act(() => wc?.navigationHistory.goForward());
  else if (input.alt && k === 'home') act(() => wc?.loadURL(toUrl('bill://newtab')));
}

// Right-click menu on pages (Electron has none by default).
function pageMenu(state, wc, p) {
  const t = [];
  const sep = () => t.length && t.at(-1).type !== 'separator' && t.push({ type: 'separator' });
  if (p.linkURL) {
    t.push({ label: 'Open Link in New Tab', click: () => { const k = state.active; newTab(state, p.linkURL); activate(state, k); } },
      { label: 'Open Link in New Window', click: () => { const w = createWindow(); w.win.webContents.once('did-finish-load', () => setTimeout(() => w.active?.view.webContents.loadURL(cleanUrl(p.linkURL)), 50)); } },
      { label: 'Open Link in New Private Window', click: () => { const w = createWindow({ privateMode: true }); w.win.webContents.once('did-finish-load', () => setTimeout(() => w.active?.view.webContents.loadURL(cleanUrl(p.linkURL)), 50)); } },
      { type: 'separator' },
      { label: 'Bookmark Link', click: () => toggleBookmark(p.linkURL, p.linkText) },
      { label: 'Copy Clean Link', click: () => require('electron').clipboard.writeText(cleanUrl(p.linkURL)) });
  }
  if (p.hasImageContents && p.srcURL) {
    sep();
    t.push({ label: 'Open Image in New Tab', click: () => newTab(state, p.srcURL) },
      { label: 'Save Image As…', click: () => wc.downloadURL(p.srcURL) },
      { label: 'Copy Image', click: () => wc.copyImageAt(p.x, p.y) },
      { label: 'Copy Image Link', click: () => require('electron').clipboard.writeText(p.srcURL) });
  }
  if (p.isEditable) {
    sep();
    t.push({ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' });
    if (p.misspelledWord) {
      t.unshift(...p.dictionarySuggestions.slice(0, 4).map((w) => ({ label: w, click: () => wc.replaceMisspelling(w) })), { type: 'separator' });
    }
  } else if (p.selectionText) {
    sep();
    const q = p.selectionText.trim().slice(0, 40);
    t.push({ role: 'copy' }, { label: `Search for “${q}${p.selectionText.length > 40 ? '…' : ''}”`, click: () => newTab(state, p.selectionText) });
  }
  if (!p.linkURL && !p.hasImageContents && !p.isEditable && !p.selectionText) {
    t.push({ label: 'Back', enabled: wc.navigationHistory.canGoBack(), click: () => wc.navigationHistory.goBack() },
      { label: 'Forward', enabled: wc.navigationHistory.canGoForward(), click: () => wc.navigationHistory.goForward() },
      { label: 'Reload', click: () => wc.reload() },
      { type: 'separator' },
      { label: 'Bookmark Page', click: () => toggleBookmark(wc.getURL(), wc.getTitle()) },
      { label: 'Save Page As…', click: () => wc.downloadURL(wc.getURL()) },
      { label: 'Print…', click: () => wc.print() },
      { label: 'Select All', role: 'selectAll' });
  }
  sep();
  t.push({ label: 'Inspect', click: () => wc.inspectElement(p.x, p.y) });
  Menu.buildFromTemplate(t).popup({ window: state.win });
}

function tabMenu(state, id) {
  const tab = state.tabs.find((t) => t.id === id); if (!tab) return;
  const wc = tab.view.webContents;
  Menu.buildFromTemplate([
    { label: 'New Tab', click: () => newTab(state) },
    { type: 'separator' },
    { label: 'Reload Tab', click: () => wc.reload() },
    { label: 'Duplicate Tab', click: () => newTab(state, wc.getURL().startsWith('file:') ? undefined : wc.getURL()) },
    { label: wc.isAudioMuted() ? 'Unmute Tab' : 'Mute Tab', click: () => { wc.setAudioMuted(!wc.isAudioMuted()); scheduleUiUpdate(); } },
    { label: 'Bookmark Tab', click: () => toggleBookmark(wc.getURL(), wc.getTitle()) },
    { type: 'separator' },
    { label: 'Close Tabs to the Right', enabled: state.tabs.indexOf(tab) < state.tabs.length - 1,
      click: () => state.tabs.slice(state.tabs.indexOf(tab) + 1).forEach((t) => closeTab(state, t.id)) },
    { label: 'Close Other Tabs', enabled: state.tabs.length > 1, click: () => { activate(state, tab); state.tabs.filter((t) => t !== tab).forEach((t) => closeTab(state, t.id)); } },
    { label: 'Reopen Closed Tab', enabled: state.closed.length > 0, click: () => reopenClosed(state) },
    { type: 'separator' },
    { label: 'Close Tab', click: () => closeTab(state, id) }
  ]).popup({ window: state.win });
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
ipcMain.handle('overlay', async (e, open, sharp) => {
  // Glass panels: snapshot the page so the UI can show it blurred behind the panel,
  // then hide the live page so the panel sits on top.
  const s = stateOf(e); if (!s?.active) return null;
  if (!open) { s.active.view.setVisible(true); return null; }
  let shot = null;
  try { const img = await Promise.race([s.active.view.webContents.capturePage(), new Promise((r) => setTimeout(r, 220))]);
    if (img && !img.isEmpty()) shot = 'data:image/jpeg;base64,' + (sharp ? img : img.resize({ width: 640 })).toJPEG(sharp ? 82 : 70).toString('base64'); } catch {}
  s.active.view.setVisible(false);
  return shot;
});
ipcMain.on('set-setting', (e, key, value) => {
  if (!(key in DEFAULTS) || typeof value !== typeof DEFAULTS[key]) return;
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
ipcMain.on('set-top', (e, h) => { const s = stateOf(e); if (s && h > 0 && h < 400) { s.top = Math.round(h); layout(s); } });
ipcMain.on('new-window', () => createWindow());
ipcMain.on('home', (e) => stateOf(e)?.active?.view.webContents.loadURL(toUrl('bill://newtab')));
ipcMain.on('tab-menu', (e, id) => { const s = stateOf(e); s && tabMenu(s, id); });
ipcMain.on('bookmark-menu', (e, url) => {
  const s = stateOf(e); if (!s) return;
  Menu.buildFromTemplate([
    { label: 'Open in New Tab', click: () => newTab(s, url) },
    { label: 'Open in New Private Window', click: () => { const w = createWindow({ privateMode: true }); w.win.webContents.once('did-finish-load', () => setTimeout(() => w.active?.view.webContents.loadURL(url), 50)); } },
    { type: 'separator' },
    { label: 'Delete Bookmark', click: () => toggleBookmark(url) }
  ]).popup({ window: s.win });
});
ipcMain.on('move-tab', (e, id, to) => {
  const s = stateOf(e); if (!s) return;
  const i = s.tabs.findIndex((t) => t.id === id); if (i < 0) return;
  const [t] = s.tabs.splice(i, 1); s.tabs.splice(Math.max(0, Math.min(s.tabs.length, to)), 0, t); sendState(s);
});
ipcMain.on('toggle-bookmark', (e, url, title) => toggleBookmark(url, title));
ipcMain.on('toggle-mute', (e, id) => { const t = stateOf(e)?.tabs.find((x) => x.id === id); if (t) { t.view.webContents.setAudioMuted(!t.view.webContents.isAudioMuted()); scheduleUiUpdate(); } });
ipcMain.on('zoom', (e, dir) => zoom(stateOf(e)?.active?.view.webContents, dir));
ipcMain.on('reopen-tab', (e) => { const s = stateOf(e); s && reopenClosed(s); });
ipcMain.on('find', (e, text, opts) => { const wc = stateOf(e)?.active?.view.webContents; if (wc && text) wc.findInPage(text, opts); });
ipcMain.on('stop-find', (e) => stateOf(e)?.active?.view.webContents.stopFindInPage('clearSelection'));
ipcMain.on('print', (e) => stateOf(e)?.active?.view.webContents.print());
ipcMain.on('fullscreen', (e) => { const w = stateOf(e)?.win; w && w.setFullScreen(!w.isFullScreen()); });
ipcMain.on('devtools', (e) => stateOf(e)?.active?.view.webContents.toggleDevTools());
ipcMain.on('download-action', (e, id, what) => {
  if (what === 'clear') { for (let i = downloads.length - 1; i >= 0; i--) if (downloads[i].state !== 'progressing') downloads.splice(i, 1); return scheduleUiUpdate(); }
  const d = downloads.find((x) => x.id === id); if (!d) return;
  if (what === 'open') shell.openPath(d.path);
  else if (what === 'show') shell.showItemInFolder(d.path);
  else if (what === 'cancel') d.cancel?.();
  scheduleUiUpdate();
});
// Page preload asks for its fingerprint seed and cosmetic (element-hiding) rules.
ipcMain.on('shield-config', (e, url) => {
  let site = '';
  try { site = siteOf(new URL(url).hostname); } catch {}
  const seed = parseInt(crypto.createHash('sha256').update(SESSION_SECRET + site).digest('hex').slice(0, 8), 16);
  const web = /^https?:/i.test(url);
  const c = brave && settings.blockAds && web ? brave.cosmetic(url) : null;
  e.returnValue = { farble: settings.fingerprint && web, seed, cosmetic: !!c, hide: c?.hide || [], exceptions: c?.exceptions || [], generichide: c?.generichide ?? true };
});
ipcMain.on('shield-generic', (e, classes, ids, exceptions) => {
  e.returnValue = brave && settings.blockAds ? brave.generic(classes.slice(0, 3000), ids.slice(0, 3000), exceptions || []) : [];
});
ipcMain.handle('version', () => app.getVersion());
ipcMain.handle('stats', () => ({ totalBlocked, settings }));

// ---------- App lifecycle ----------
app.commandLine.appendSwitch('disable-features', 'InterestFeedContentSuggestions,PrivacySandboxAdsAPIs,FledgeInterestGroups,BrowsingTopics,AttributionReportingCrossAppWeb');
app.commandLine.appendSwitch('enable-features', 'ReduceUserAgent,BackForwardCache');

app.whenReady().then(async () => {
  Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate([
    { role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }
  ]) : null);
  createWindow();
  loadBlocker().then(() => {
    for (const st of windows) if (settings.blockAds && blocker) { blocker.enableBlockingInSession(st.ses); installRules(st.ses); }
    console.log('Shield engine:', brave ? 'Brave adblock-rust' : 'Ghostery');
  }).catch((err) => console.error('Ad blocker failed to load:', err));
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
      if (process.env.BILL_UI_EVAL) console.log('EVAL', await s.win.webContents.executeJavaScript(process.env.BILL_UI_EVAL).catch((e) => e));
      await new Promise((r) => setTimeout(r, 1200));
      console.log('URL', s.active.view.webContents.getURL(), await s.win.webContents.executeJavaScript("(document.querySelector('.panel.on')||{}).id+' '+document.getElementById('backdrop').className"));
      if (process.env.BILL_PAGE_EVAL) console.log('PAGE', await s.active.view.webContents.executeJavaScript(process.env.BILL_PAGE_EVAL).catch((e) => String(e)));
      s.win.webContents.invalidate(); await new Promise((r) => setTimeout(r, 400));
      fs.writeFileSync(path.join(process.env.BILL_SHOT, 'ui.png'), (await s.win.webContents.capturePage()).toPNG());
      fs.writeFileSync(path.join(process.env.BILL_SHOT, 'page.png'), (await s.active.view.webContents.capturePage()).toPNG());
      console.log('BLOCKED', blockedPerTab.get(s.active.view.webContents.id) || 0, 'TOTAL', totalBlocked);
      app.quit();
    }, process.env.BILL_TEST_URL ? 9000 : 3000);
  }, 2500));
}
