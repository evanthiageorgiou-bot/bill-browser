// New tab: search box uses the engine chosen in Settings (?e=...), plus quick links.
const ENGINES = {
  duckduckgo: ['DuckDuckGo', 'https://duckduckgo.com/?q='],
  brave: ['Brave Search', 'https://search.brave.com/search?q='],
  startpage: ['Startpage', 'https://www.startpage.com/do/search?q='],
  google: ['Google', 'https://www.google.com/search?q=']
};
const [name, base] = ENGINES[new URLSearchParams(location.search).get('e')] || ENGINES.duckduckgo;
const q = document.getElementById('q');
q.placeholder = `Search privately with ${name} or enter address`;
document.getElementById('f').addEventListener('submit', (e) => {
  e.preventDefault();
  const t = q.value.trim(); if (!t) return;
  location.href = /^[a-z]+:\/\//i.test(t) ? t : /^[^\s]+\.[a-z]{2,}(\/\S*)?$/i.test(t) ? 'https://' + t : base + encodeURIComponent(t);
});

const P = {
  book: '<path d="M4 19.5V5a2 2 0 0 1 2-2h14v16H6.5a2.5 2.5 0 0 0 0 5H20"/>',
  play: '<rect x="2" y="5" width="20" height="14" rx="4"/><path d="m10 9 5 3-5 3z" fill="currentColor"/>',
  code: '<path d="m16 18 6-6-6-6"/><path d="m8 6-6 6 6 6"/>',
  chat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L3 21l1.9-6.4A8 8 0 1 1 21 12z"/>',
  news: '<path d="M4 4h13v16H6a2 2 0 0 1-2-2z"/><path d="M17 8h3v10a2 2 0 0 1-2 2"/><path d="M8 8h5M8 12h5M8 16h3"/>',
  map: '<path d="m9 3-6 3v15l6-3 6 3 6-3V3l-6 3z"/><path d="M9 3v15M15 6v15"/>',
  mail: '<rect x="2" y="4" width="20" height="16" rx="3"/><path d="m2 7 10 6 10-6"/>',
  globe: '<circle cx="12" cy="12" r="9.5"/><path d="M2.5 12h19"/><path d="M12 2.5a14.5 14.5 0 0 1 0 19 14.5 14.5 0 0 1 0-19"/>'
};
const LINKS = [
  ['Wikipedia', 'https://en.wikipedia.org', 'book', '#6b7bff,#3d5bff'],
  ['YouTube', 'https://www.youtube.com', 'play', '#ff5a6e,#ff3d9a'],
  ['GitHub', 'https://github.com', 'code', '#8a8fa8,#4a4f68'],
  ['Reddit', 'https://www.reddit.com', 'chat', '#ff8a3d,#ff5a3d'],
  ['Hacker News', 'https://news.ycombinator.com', 'news', '#ffb33d,#ff7a1a'],
  ['Maps', 'https://www.openstreetmap.org', 'map', '#22e0b8,#1b9c7f'],
  ['Proton Mail', 'https://proton.me/mail', 'mail', '#a77bff,#6d4aff'],
  ['BBC News', 'https://www.bbc.com/news', 'globe', '#5fb4ff,#2b7bff']
];
document.getElementById('links').innerHTML = LINKS.map(([t, u, ic, g], i) =>
  `<a href="${u}" style="animation-delay:${i * 0.04}s"><div class="tile" style="background:linear-gradient(135deg,${g})"><svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${P[ic]}</svg></div><span>${t}</span></a>`).join('');

const tick = () => {
  const d = new Date();
  document.getElementById('clock').textContent = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const h = d.getHours();
  document.getElementById('greet').textContent = h < 5 ? 'Good night' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
};
tick(); setInterval(tick, 10000);
