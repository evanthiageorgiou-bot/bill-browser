// Bill Browser glass UI: renders tabs, toolbar and privacy panels from state sent by main.js.
const $ = (id) => document.getElementById(id);
const url = $('url');
let state = null;
let editing = false;
let lastCount = 0;

document.body.classList.toggle('mac', bill.platform === 'darwin');
document.body.classList.toggle('private', new URLSearchParams(location.search).get('private') === '1');

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function renderTabs() {
  const box = $('tabs');
  const existing = new Map([...box.querySelectorAll('.tab')].map((el) => [+el.dataset.id, el]));
  const keep = new Set();
  for (const t of state.tabs) {
    keep.add(t.id);
    let el = existing.get(t.id);
    if (!el) {
      el = document.createElement('div');
      el.className = 'tab';
      el.dataset.id = t.id;
      el.addEventListener('mousedown', (e) => { if (e.button === 1) bill.closeTab(t.id); });
      el.addEventListener('click', (e) => {
        if (e.target.classList.contains('x')) bill.closeTab(t.id); else bill.switchTab(t.id);
      });
      box.insertBefore(el, $('newtab'));
    }
    const icon = t.loading ? '<div class="spin"></div>'
      : t.favicon ? `<img src="${esc(t.favicon)}" onerror="this.outerHTML='<div class=dot></div>'">` : '<div class="dot"></div>';
    const html = `${icon}<span class="title">${esc(t.title)}</span><span class="x">×</span>`;
    if (el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html; }
    el.classList.toggle('active', t.id === state.active);
    el.classList.toggle('glass', t.id === state.active);
    el.title = t.title;
  }
  for (const [id, el] of existing) if (!keep.has(id)) {
    el.style.transition = 'transform .2s, opacity .2s';
    el.style.transform = 'scale(.6)'; el.style.opacity = '0';
    setTimeout(() => el.remove(), 200);
  }
}

function render() {
  const tab = state.tabs.find((t) => t.id === state.active);
  renderTabs();
  if (!tab) return;
  if (!editing) url.value = tab.url;
  $('lock').textContent = !tab.url ? '🔍' : tab.secure ? '🔒' : '⚠️';
  $('back').classList.toggle('off', !tab.canBack);
  $('fwd').classList.toggle('off', !tab.canForward);
  $('reload').textContent = tab.loading ? '✕' : '↻';
  const p = $('progress');
  if (tab.loading) { p.style.opacity = 1; p.style.width = '70%'; }
  else { p.style.width = '100%'; setTimeout(() => { p.style.opacity = 0; p.style.width = '0'; }, 400); }

  const c = $('count');
  if (tab.blocked !== lastCount) {
    c.textContent = tab.blocked;
    c.classList.add('bump'); setTimeout(() => c.classList.remove('bump'), 220);
    lastCount = tab.blocked;
  }
  $('pageBlocked').textContent = tab.blocked;
  $('totalBlocked').textContent = state.totalBlocked.toLocaleString();
  $('conn').textContent = !tab.url ? 'Local page' : tab.secure ? '🔒 Encrypted (HTTPS)' : '⚠️ Not encrypted';
  try { $('shieldSite').textContent = tab.url ? new URL(tab.url).hostname : 'New tab'; } catch {}
  for (const sw of document.querySelectorAll('.switch')) sw.classList.toggle('on', !!state.settings[sw.dataset.key]);
  $('search').value = state.settings.search;
}

bill.onState((s) => { state = s; render(); });
bill.onFocusAddress(() => { url.focus(); url.select(); });

// New tab button
const nt = document.createElement('div');
nt.id = 'newtab'; nt.className = 'glass'; nt.textContent = '+'; nt.title = 'New tab (Ctrl+T)';
nt.onclick = () => bill.newTab();
$('tabs').appendChild(nt);

$('back').onclick = () => bill.back();
$('fwd').onclick = () => bill.forward();
$('reload').onclick = () => bill.reload();
url.addEventListener('focus', () => { editing = true; setTimeout(() => url.select(), 0); });
url.addEventListener('blur', () => { editing = false; if (state) render(); });
url.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && url.value.trim()) { bill.navigate(url.value); url.blur(); }
  if (e.key === 'Escape') url.blur();
});

// Glass panels with blurred page snapshot behind them
let openPanel = null;
async function toggle(id) {
  const panel = $(id);
  const opening = openPanel !== panel;
  if (openPanel) openPanel.classList.remove('on');
  if (opening) {
    const shot = await bill.overlay(true);
    const bd = $('backdrop');
    bd.style.backgroundImage = shot ? `url(${shot})` : 'none';
    bd.classList.add('on');
    panel.classList.add('on');
    openPanel = panel;
  } else closePanels();
}
function closePanels() {
  if (openPanel) openPanel.classList.remove('on');
  openPanel = null;
  $('backdrop').classList.remove('on');
  setTimeout(() => bill.overlay(false), 180);
}
$('shield').onclick = () => toggle('shieldPanel');
$('menu').onclick = () => toggle('menuPanel');
$('backdrop').onclick = closePanels;
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePanels(); });

for (const sw of document.querySelectorAll('.switch')) {
  sw.onclick = () => bill.setSetting(sw.dataset.key, !sw.classList.contains('on'));
}
$('search').onchange = (e) => bill.setSetting('search', e.target.value);
$('privateWin').onclick = () => { closePanels(); bill.privateWindow(); };
$('clear').onclick = async () => {
  $('clear').textContent = '🧹 Clearing…';
  await bill.clearData();
  $('clear').textContent = '✅ Cleared';
  setTimeout(() => ($('clear').textContent = '🧹 Clear cookies & cache now'), 1600);
};
