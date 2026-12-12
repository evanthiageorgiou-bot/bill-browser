// Bill Browser window UI: tabs, toolbar, address bar, panels. State comes from main.js.
const $ = (id) => document.getElementById(id);
const url = $('url');
let state = null;
let editing = false;
let lastCount = 0;

document.body.classList.toggle('mac', bill.platform === 'darwin');
const isPrivate = new URLSearchParams(location.search).get('private') === '1';
document.body.classList.toggle('private', isPrivate);
hydrateIcons();

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const mono = (text) => esc((hostOf(text) || text || '?').replace(/^www\./, '')[0]?.toUpperCase() || '?');
const activeTab = () => state?.tabs.find((t) => t.id === state.active);
const bytes = (n) => n >= 1e9 ? (n / 1e9).toFixed(1) + ' GB' : n >= 1e6 ? (n / 1e6).toFixed(1) + ' MB' : n >= 1e3 ? Math.round(n / 1e3) + ' KB' : n + ' B';

// Tell main.js how tall the toolbar is so the page sits right below it.
new ResizeObserver(() => {
  const h = $('chrome').offsetHeight;
  document.body.style.setProperty('--top', h + 'px');
  bill.setTop(h);
}).observe($('chrome'));

// ---------------- Tabs ----------------
let dragId = null;
function renderTabs() {
  const box = $('tabstrip');
  const existing = new Map([...box.querySelectorAll('.tab')].map((el) => [+el.dataset.id, el]));
  const narrow = state.tabs.length > Math.floor(box.parentElement.clientWidth / 70);
  state.tabs.forEach((t, i) => {
    let el = existing.get(t.id);
    existing.delete(t.id);
    if (!el) {
      el = document.createElement('div');
      el.className = 'tab';
      el.dataset.id = t.id;
      el.draggable = true;
      el.addEventListener('mousedown', (e) => { if (e.button === 1) { e.preventDefault(); bill.closeTab(t.id); } });
      el.addEventListener('click', (e) => {
        if (e.target.closest('.x')) bill.closeTab(t.id);
        else if (e.target.closest('.audio')) bill.toggleMute(t.id);
        else bill.switchTab(t.id);
      });
      el.addEventListener('contextmenu', (e) => { e.preventDefault(); bill.tabMenu(t.id); });
      el.addEventListener('dragstart', (e) => { dragId = t.id; el.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; });
      el.addEventListener('dragend', () => { dragId = null; el.classList.remove('dragging'); box.querySelectorAll('.drop-before').forEach((x) => x.classList.remove('drop-before')); });
      el.addEventListener('dragover', (e) => { if (dragId == null) return; e.preventDefault(); box.querySelectorAll('.drop-before').forEach((x) => x.classList.remove('drop-before')); el.classList.add('drop-before'); });
      el.addEventListener('drop', (e) => {
        e.preventDefault();
        if (dragId == null || dragId === t.id) return;
        const to = state.tabs.findIndex((x) => x.id === t.id);
        const from = state.tabs.findIndex((x) => x.id === dragId);
        bill.moveTab(dragId, from < to ? to - 1 : to);
      });
    }
    if (box.children[i] !== el) box.insertBefore(el, box.children[i] || null);
    const fav = t.loading ? '<div class="spin"></div>'
      : t.favicon ? `<img src="${esc(t.favicon)}" onerror="this.outerHTML='<div class=mono>${mono(t.url)}</div>'">`
      : t.url ? `<div class="mono">${mono(t.url)}</div>` : icon('sparkle', 15);
    const audio = t.muted ? `<div class="audio" title="Unmute tab">${icon('muted', 15)}</div>`
      : t.audible ? `<div class="audio" title="Mute tab">${icon('volume', 15)}</div>` : '';
    const html = `<div class="fav">${fav}</div><span class="title">${esc(t.title)}</span>${audio}<div class="x" title="Close tab (Ctrl+W)">${icon('close', 14)}</div>`;
    if (el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html; }
    el.classList.toggle('active', t.id === state.active);
    el.classList.toggle('narrow', narrow);
    el.title = t.title + (t.url ? '\n' + t.url : '');
  });
  for (const [, el] of existing) {
    el.style.transition = 'transform .18s, opacity .18s, width .18s';
    el.style.transform = 'scale(.7)'; el.style.opacity = '0';
    setTimeout(() => el.remove(), 180);
  }
}

// ---------------- Toolbar ----------------
function prettyUrl(u) {
  try {
    const x = new URL(u);
    const host = x.hostname.replace(/^www\./, '');
    const rest = (x.pathname === '/' ? '' : x.pathname) + x.search + x.hash;
    return `<b>${esc(host)}</b>${esc(rest)}`;
  } catch { return esc(u); }
}

function render() {
  const tab = activeTab();
  renderTabs();
  document.body.classList.toggle('bmbar', !!state.settings.showBookmarksBar);
  document.body.classList.toggle('hasbm', state.bookmarks.length > 0);
  renderBookmarks();
  renderDownloads();
  if (!tab) return;

  if (!editing) {
    url.value = tab.url;
    $('urlpretty').innerHTML = prettyUrl(tab.url);
  }
  $('urlwrap').classList.toggle('pretty', !editing && !!tab.url);

  const id = $('identity');
  id.className = 'ubtn ' + (!tab.url ? '' : tab.secure ? 'secure' : 'insecure');
  id.innerHTML = !tab.url ? icon('search', 16) : tab.secure ? icon('lock', 16) : icon('warn', 16) + '<span class="lbl">Not secure</span>';

  const marked = !!tab.url && state.bookmarks.some((b) => b.url === tab.url);
  $('star').classList.toggle('on', marked);
  $('star').style.display = tab.url ? '' : 'none';
  $('star').title = marked ? 'Edit bookmark: click to remove (Ctrl+D)' : 'Bookmark this page (Ctrl+D)';
  $('zoomBadge').textContent = tab.zoom + '%';
  $('zoomBadge').classList.toggle('on', tab.zoom !== 100);
  $('zoomVal').textContent = tab.zoom + '%';

  $('back').classList.toggle('off', !tab.canBack);
  $('fwd').classList.toggle('off', !tab.canForward);
  const r = $('reload');
  const want = tab.loading ? 'stop' : 'reload';
  if (r.dataset.icon !== want) { r.innerHTML = icon(want); r.dataset.icon = want; r.title = tab.loading ? 'Stop (Esc)' : 'Reload (Ctrl+R)'; }

  const p = $('progress');
  if (tab.loading) { p.style.opacity = 1; p.style.width = '70%'; }
  else if (p.style.width !== '0px' && p.style.width) { p.style.width = '100%'; setTimeout(() => { p.style.opacity = 0; setTimeout(() => (p.style.width = '0'), 400); }, 300); }

  const c = $('count');
  if (tab.blocked !== lastCount) {
    c.textContent = tab.blocked > 999 ? '999+' : tab.blocked;
    c.classList.add('bump'); setTimeout(() => c.classList.remove('bump'), 220);
    lastCount = tab.blocked;
  }
  const sh = $('shield'), shIcon = state.settings.blockAds ? 'shield' : 'shieldOff';
  sh.classList.toggle('disabled', !state.settings.blockAds);
  if (sh.dataset.icon !== shIcon) { sh.querySelector('svg').outerHTML = icon(shIcon); sh.dataset.icon = shIcon; }
  $('pageBlocked').textContent = tab.blocked;
  $('totalBlocked').textContent = state.totalBlocked.toLocaleString();
  $('conn').textContent = !tab.url ? 'Bill page, nothing leaves your device' : tab.secure ? 'Secure, encrypted with HTTPS' : 'Not encrypted: others on the network could see this page';
  $('connIcon').innerHTML = icon(!tab.url || tab.secure ? 'lock' : 'warn');
  $('shieldSite').textContent = tab.url ? hostOf(tab.url) : 'New tab';

  for (const sw of document.querySelectorAll('.switch')) sw.classList.toggle('on', !!state.settings[sw.dataset.key]);
  $('search').value = state.settings.search;
  $('barCheck').innerHTML = state.settings.showBookmarksBar ? icon('check', 16) : '';
  $('reopenItem').classList.toggle('off', !state.closedCount);
}

// ---------------- Bookmarks ----------------
let bmKey = '';
function renderBookmarks() {
  const key = JSON.stringify(state.bookmarks);
  if (key === bmKey) return;
  bmKey = key;
  const bar = $('bmbar');
  bar.innerHTML = state.bookmarks.length ? '' : '<span class="bmempty">Bookmark pages with Ctrl+D or the star in the address bar. They show up here.</span>';
  for (const b of state.bookmarks) {
    const el = document.createElement('div');
    el.className = 'bm';
    el.title = `${b.title}\n${b.url}`;
    el.innerHTML = `<div class="mono">${mono(b.url)}</div><span>${esc(b.title)}</span>`;
    el.onclick = () => bill.navigate(b.url);
    el.onauxclick = (e) => { if (e.button === 1) bill.newTab(b.url); };
    el.oncontextmenu = (e) => { e.preventDefault(); bill.bookmarkMenu(b.url); };
    bar.appendChild(el);
  }
  const list = $('bmList');
  list.innerHTML = state.bookmarks.length ? '' : '<div class="empty">No bookmarks yet.<br>Tap the star in the address bar to save a page.</div>';
  for (const b of state.bookmarks) {
    const el = document.createElement('div');
    el.className = 'item';
    el.innerHTML = `<div class="fi">${mono(b.url)}</div><div class="meta"><div>${esc(b.title)}</div><small>${esc(hostOf(b.url))}</small></div><div class="tbtn sm" title="Delete">${icon('trash', 15)}</div>`;
    el.onclick = (e) => {
      if (e.target.closest('.tbtn')) return bill.toggleBookmark(b.url);
      closePanels(); bill.navigate(b.url);
    };
    list.appendChild(el);
  }
}

// ---------------- Downloads ----------------
let dlSeen = 0;
function renderDownloads() {
  const ds = state.downloads;
  const btn = $('dlBtn');
  btn.classList.toggle('has', ds.length > 0);
  const active = ds.filter((d) => d.state === 'progressing');
  btn.classList.toggle('active', active.length > 0);
  if (active.length) {
    const tot = active.reduce((a, d) => a + (d.total || 0), 0), got = active.reduce((a, d) => a + d.received, 0);
    btn.querySelector('circle').style.strokeDashoffset = 100.5 * (1 - (tot ? got / tot : .3));
  }
  const list = $('dlList');
  list.innerHTML = ds.length ? '' : '<div class="empty">No downloads yet.</div>';
  for (const d of ds) {
    const pct = d.total ? Math.round((d.received / d.total) * 100) : 0;
    const status = d.state === 'progressing' ? `${bytes(d.received)}${d.total ? ' of ' + bytes(d.total) : ''}`
      : d.state === 'completed' ? `${bytes(d.received)} · Done` : d.state === 'cancelled' ? 'Cancelled' : 'Failed';
    const el = document.createElement('div');
    el.className = 'item';
    el.innerHTML = `<div class="fi">${icon('file', 17)}</div><div class="meta"><div>${esc(d.name)}</div><small>${status}</small>${d.state === 'progressing' ? `<div class="bar2"><i style="width:${pct}%"></i></div>` : ''}</div>`
      + (d.state === 'progressing' ? `<div class="tbtn sm" data-a="cancel" title="Cancel">${icon('stop', 15)}</div>`
        : d.state === 'completed' ? `<div class="tbtn sm" data-a="show" title="Show in folder">${icon('folder', 15)}</div>` : '');
    el.onclick = (e) => {
      const a = e.target.closest('[data-a]');
      if (a) bill.downloadAction(d.id, a.dataset.a);
      else if (d.state === 'completed') bill.downloadAction(d.id, 'open');
    };
    list.appendChild(el);
  }
  if (ds.length > dlSeen) { btn.classList.remove('pulse'); void btn.offsetWidth; btn.classList.add('pulse'); }
  dlSeen = ds.length;
}
$('dlClear').onclick = () => bill.downloadAction(0, 'clear');

// ---------------- Overlay (panels & suggestions sit over a snapshot of the page) ----------------
let overlayOn = false;
async function showOverlay(blur) {
  const bd = $('backdrop');
  bd.classList.toggle('blur', blur);
  if (!overlayOn) {
    overlayOn = true;
    const shot = await bill.overlay(true, !blur);
    bd.style.backgroundImage = shot ? `url(${shot})` : 'none';
  }
  bd.classList.add('on');
}
function hideOverlay() {
  if (!overlayOn) return;
  overlayOn = false;
  $('backdrop').classList.remove('on');
  setTimeout(() => { if (!overlayOn) bill.overlay(false); }, 150);
}

let openPanel = null;
async function togglePanel(id, force) {
  const panel = $(id);
  if (openPanel === panel && !force) return closePanels();
  closeSuggest(true);
  if (openPanel) openPanel.classList.remove('on');
  for (const b of document.querySelectorAll('.tbtn.on')) b.classList.remove('on');
  ({ shieldPanel: 'shield', menuPanel: 'menu', dlPanel: 'dlBtn' })[id] && $(({ shieldPanel: 'shield', menuPanel: 'menu', dlPanel: 'dlBtn' })[id]).classList.add('on');
  openPanel = panel;
  await showOverlay(true);
  panel.classList.add('on');
}
function closePanels() {
  if (openPanel) openPanel.classList.remove('on');
  openPanel = null;
  for (const b of document.querySelectorAll('.tbtn.on')) b.classList.remove('on');
  if (!suggestOn) hideOverlay();
}
$('backdrop').onclick = () => { closePanels(); if (suggestOn) url.blur(); };
$('shield').onclick = () => togglePanel('shieldPanel');
$('identity').onclick = () => togglePanel('shieldPanel');
$('menu').onclick = () => togglePanel('menuPanel');
$('dlBtn').onclick = () => togglePanel('dlPanel');
bill.onOpenPanel((id) => togglePanel(id, true));
bill.onDownloadStarted(() => {});

const ACTIONS = {
  newTab: () => bill.newTab(), newWindow: () => bill.newWindow(), privateWindow: () => bill.privateWindow(),
  bookmarks: () => togglePanel('bmPanel', true), downloads: () => togglePanel('dlPanel', true), reopen: () => bill.reopenTab(),
  zoomIn: () => bill.zoom(1), zoomOut: () => bill.zoom(-1), zoomReset: () => bill.zoom(0), fullscreen: () => bill.fullscreen(),
  print: () => bill.print(), find: () => openFind(), devtools: () => bill.devtools(),
  toggleBar: () => bill.setSetting('showBookmarksBar', !state.settings.showBookmarksBar),
  settings: () => togglePanel('settingsPanel', true), about: () => togglePanel('aboutPanel', true),
  clear: async () => {
    $('clearLabel').textContent = 'Clearing…';
    await bill.clearData();
    $('clearLabel').textContent = 'Cleared';
    setTimeout(() => ($('clearLabel').textContent = 'Clear cookies & site data'), 1500);
  }
};
const STAY = new Set(['zoomIn', 'zoomOut', 'zoomReset', 'toggleBar', 'clear', 'bookmarks', 'downloads', 'settings', 'about']);
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const act = el.dataset.act;
  if (!STAY.has(act)) closePanels();
  ACTIONS[act]?.();
});
for (const sw of document.querySelectorAll('.switch')) sw.onclick = () => bill.setSetting(sw.dataset.key, !sw.classList.contains('on'));
$('search').onchange = (e) => bill.setSetting('search', e.target.value);
bill.version().then((v) => ($('ver').textContent = `Version ${v}${isPrivate ? ' · Private window' : ''}`));

$('back').onclick = () => bill.back();
$('fwd').onclick = () => bill.forward();
$('reload').onclick = () => bill.reload();
$('home').onclick = () => bill.home();
$('newtab').onclick = () => bill.newTab();
$('tabs').addEventListener('dblclick', (e) => { if (e.target.id === 'tabstrip' || e.target.id === 'tabs') bill.newTab(); });
$('star').onclick = () => { const t = activeTab(); t?.url && bill.toggleBookmark(t.url, t.title); };
$('zoomBadge').onclick = () => bill.zoom(0);

// ---------------- Address bar & suggestions ----------------
let suggestOn = false, sel = 0, items = [];
const ENGINES = { duckduckgo: 'DuckDuckGo', brave: 'Brave Search', startpage: 'Startpage', google: 'Google' };
const looksLikeUrl = (t) => /^[a-z]+:\/\//i.test(t) || /^[^\s]+\.[a-z]{2,}(\/\S*)?$/i.test(t) || /^localhost(:\d+)?/.test(t);

function buildSuggestions(text) {
  const q = text.trim().toLowerCase();
  const out = [];
  if (!q) return out;
  const forceSearch = q.startsWith('?');
  const term = forceSearch ? text.trim().slice(1).trim() : text.trim();
  if (!forceSearch && looksLikeUrl(term)) out.push({ kind: 'visit', title: term, go: () => bill.navigate(term) });
  out.push({ kind: 'search', title: term || 'Type to search', go: () => term && bill.navigate('?' + term) });
  if (forceSearch) return out;
  const match = (s) => (s || '').toLowerCase().includes(q);
  const tabs = state.tabs.filter((t) => t.id !== state.active && t.url && (match(t.title) || match(t.url))).slice(0, 4);
  for (const t of tabs) out.push({ kind: 'tab', title: t.title, url: t.url, go: () => bill.switchTab(t.id) });
  const bms = state.bookmarks.filter((b) => match(b.title) || match(b.url)).slice(0, 5);
  for (const b of bms) out.push({ kind: 'bookmark', title: b.title, url: b.url, go: () => bill.navigate(b.url) });
  return out;
}

function renderSuggest() {
  const box = $('suggest');
  const icons = { visit: 'globe', search: 'search', tab: 'tab', bookmark: 'star' };
  const tags = { search: `Search with ${ENGINES[state.settings.search]}`, visit: 'Visit', tab: 'Switch to tab', bookmark: 'Bookmark' };
  box.innerHTML = items.map((it, i) => `<div class="sg ${i === sel ? 'sel' : ''}" data-i="${i}">${icon(icons[it.kind], 17)}
    <span class="t">${esc(it.title)}</span>${it.url ? `<span class="u">${esc(hostOf(it.url))}</span>` : ''}<span class="tag">${tags[it.kind]}</span></div>`).join('')
    + `<div class="sghead">${icon('shield', 12).replace('class="ic ', 'style="display:inline;vertical-align:-2px" class="ic ')} Nothing you type is sent anywhere until you press Enter</div>`;
  const r = $('urlbar').getBoundingClientRect();
  box.style.left = r.left + 'px';
  box.style.width = r.width + 'px';
  box.style.right = 'auto';
  box.style.top = (r.bottom - 6) + 'px';
}
async function openSuggest() {
  if (!suggestOn) { suggestOn = true; await showOverlay(false); }
  $('suggest').classList.add('on');
  $('urlbar').style.borderRadius = '11px 11px 0 0';
}
function closeSuggest(keepOverlay) {
  if (!suggestOn) return;
  suggestOn = false;
  $('suggest').classList.remove('on');
  $('urlbar').style.borderRadius = '';
  if (!keepOverlay && !openPanel) hideOverlay();
}
function updateSuggest() {
  items = buildSuggestions(url.value);
  sel = 0;
  if (!items.length) return closeSuggest();
  renderSuggest();
  openSuggest();
}
$('suggest').addEventListener('mousedown', (e) => {
  const el = e.target.closest('.sg'); if (!el) return;
  e.preventDefault();
  items[+el.dataset.i].go();
  url.blur();
});

url.addEventListener('focus', () => {
  editing = true;
  closePanels();
  $('urlwrap').classList.remove('pretty');
  setTimeout(() => url.select(), 0);
});
url.addEventListener('blur', () => { editing = false; closeSuggest(); if (state) render(); });
url.addEventListener('input', updateSuggest);
url.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown' && suggestOn) { e.preventDefault(); sel = (sel + 1) % items.length; renderSuggest(); }
  else if (e.key === 'ArrowUp' && suggestOn) { e.preventDefault(); sel = (sel - 1 + items.length) % items.length; renderSuggest(); }
  else if (e.key === 'Enter' && url.value.trim()) {
    if (suggestOn && items[sel]) items[sel].go(); else bill.navigate(url.value);
    url.blur();
  } else if (e.key === 'Escape') {
    if (suggestOn) closeSuggest(); else { url.value = activeTab()?.url || ''; url.blur(); }
  }
});
bill.onFocusAddress((prefix) => {
  url.focus();
  if (prefix) { url.value = prefix; updateSuggest(); } else url.select();
});

// ---------------- Find in page ----------------
const fi = $('findInput');
function openFind() {
  document.body.classList.add('finding');
  setTimeout(() => { fi.focus(); fi.select(); if (fi.value) runFind(true); }, 30);
}
function closeFind() {
  document.body.classList.remove('finding');
  bill.stopFind();
  $('findCount').textContent = '';
}
function runFind(fresh, back = false) {
  if (!fi.value) { bill.stopFind(); $('findCount').textContent = ''; $('findbox').classList.remove('none'); return; }
  bill.find(fi.value, { findNext: fresh, forward: !back, matchCase: $('findCase').checked });
}
fi.addEventListener('input', () => runFind(true));
fi.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') runFind(false, e.shiftKey);
  if (e.key === 'Escape') closeFind();
});
$('findCase').onchange = () => runFind(true);
$('findNext').onclick = () => runFind(false);
$('findPrev').onclick = () => runFind(false, true);
$('findClose').onclick = closeFind;
bill.onFindOpen(openFind);
bill.onFindNext((back) => { if (!document.body.classList.contains('finding')) openFind(); else runFind(false, back); });
bill.onFound(({ active, matches }) => {
  $('findCount').textContent = matches ? `${active} of ${matches} match${matches === 1 ? '' : 'es'}` : 'Phrase not found';
  $('findbox').classList.toggle('none', !matches && !!fi.value);
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && openPanel) closePanels();
});
window.addEventListener('resize', () => { if (state) renderTabs(); if (suggestOn) renderSuggest(); });

bill.onState((s) => { state = s; render(); });
