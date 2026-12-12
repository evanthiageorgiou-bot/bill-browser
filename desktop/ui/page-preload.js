// Runs in every page before its own scripts: Brave-style fingerprint "farbling" and cosmetic filtering.
const { ipcRenderer, webFrame } = require('electron');
const cfg = ipcRenderer.sendSync('shield-config', location.href);

if (cfg.farble) {
  // Seed is per site and per browser session, like Brave: stable on a site, different across sites.
  webFrame.executeJavaScript(`(() => {
    let s = ${cfg.seed} >>> 0;
    const rnd = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; };
    const def = (o, k, v) => { try { Object.defineProperty(o, k, { get: () => v, configurable: true }); } catch {} };
    const wrap = (proto, name, fn) => { const orig = proto[name]; if (!orig) return;
      const w = { [name](...a) { return fn.call(this, orig, a); } }[name];
      w.toString = () => 'function ' + name + '() { [native code] }'; proto[name] = w; };
    // Canvas: invisible per-site noise on read-back.
    const noise = (img) => { const d = img.data; for (let i = 0; i < d.length; i += 4 * (7 + (rnd() * 11 | 0))) d[i] ^= 1; return img; };
    wrap(CanvasRenderingContext2D.prototype, 'getImageData', function (o, a) { return noise(o.apply(this, a)); });
    const touch = (c) => { try { const x = c.getContext('2d'); if (x && c.width && c.height) { const p = x.getImageData(0, 0, 1, 1); x.putImageData(p, 0, 0); } } catch {} };
    wrap(HTMLCanvasElement.prototype, 'toDataURL', function (o, a) { touch(this); return o.apply(this, a); });
    wrap(HTMLCanvasElement.prototype, 'toBlob', function (o, a) { touch(this); return o.apply(this, a); });
    // Audio: tiny per-site noise.
    if (window.AudioBuffer) wrap(AudioBuffer.prototype, 'getChannelData', function (o, a) {
      const d = o.apply(this, a); if (!d.__f) { for (let i = 0; i < d.length; i += 100) d[i] += (rnd() - .5) * 1e-7; try { d.__f = 1; } catch {} } return d; });
    // WebGL: generic GPU strings.
    for (const P of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) if (P) wrap(P.prototype, 'getParameter', function (o, a) {
      if (a[0] === 37445) return 'Google Inc.'; if (a[0] === 37446) return 'ANGLE (Generic GPU)'; return o.apply(this, a); });
    // Hardware hints: plausible random values per site.
    def(Navigator.prototype, 'hardwareConcurrency', [2, 4, 8][rnd() * 3 | 0]);
    def(Navigator.prototype, 'deviceMemory', 8);
    def(Navigator.prototype, 'plugins', navigator.plugins);
  })();`);
}

if (cfg.cosmetic) {
  const style = (sels) => {
    if (!sels.length) return;
    const st = document.createElement('style');
    st.textContent = sels.join(',\n') + '{display:none!important}';
    (document.head || document.documentElement).appendChild(st);
  };
  const seen = new Set();
  const scan = () => {
    const classes = new Set(), ids = new Set();
    for (const el of document.querySelectorAll('[class],[id]')) {
      if (el.id && !seen.has('#' + el.id)) { ids.add(el.id); seen.add('#' + el.id); }
      for (const c of el.classList) if (!seen.has('.' + c)) { classes.add(c); seen.add('.' + c); }
    }
    if (classes.size || ids.size) style(ipcRenderer.sendSync('shield-generic', [...classes], [...ids], cfg.exceptions));
  };
  document.addEventListener('DOMContentLoaded', () => {
    style(cfg.hide);
    if (!cfg.generichide) { scan(); let t; new MutationObserver(() => { clearTimeout(t); t = setTimeout(scan, 400); }).observe(document.documentElement, { childList: true, subtree: true }); }
  });
}
