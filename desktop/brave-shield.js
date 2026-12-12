// Bill Shield on Brave's engine: adblock-rust (the engine inside Brave Shields), fed the
// same kind of lists Brave uses. Falls back to null when the native module is missing.
// SPDX-License-Identifier: MIT
const fs = require('fs');
const path = require('path');

let adblock = null;
try { adblock = require('adblock-rs'); } catch { adblock = null; }

const LISTS = [
  'https://easylist.to/easylist/easylist.txt',
  'https://easylist.to/easylist/easyprivacy.txt',
  'https://secure.fanboy.co.nz/fanboy-cookiemonster.txt',
  'https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/filters.txt',
  'https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/privacy.txt',
  'https://raw.githubusercontent.com/uBlockOrigin/uAssets/master/filters/unbreak.txt',
  'https://raw.githubusercontent.com/brave/adblock-lists/master/brave-lists/brave-specific.txt',
  'https://raw.githubusercontent.com/brave/adblock-lists/master/brave-unbreak.txt'
];
const WEEK = 7 * 24 * 3600 * 1000;

const TYPES = {
  mainFrame: 'document', subFrame: 'subdocument', stylesheet: 'stylesheet', script: 'script', image: 'image',
  font: 'font', object: 'object', xhr: 'xmlhttprequest', ping: 'ping', cspReport: 'csp_report', media: 'media',
  webSocket: 'websocket', other: 'other'
};

async function fetchText(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.text();
}

async function buildEngine(dir) {
  const bin = path.join(dir, 'brave-engine.dat');
  let engine = null;
  try {
    const st = fs.statSync(bin);
    engine = new adblock.Engine(new adblock.FilterSet(false));
    engine.deserialize(fs.readFileSync(bin).buffer.slice(0));
    if (Date.now() - st.mtimeMs < WEEK) return engine;
  } catch { engine = null; }
  // Download fresh lists (weekly). Keep the cached engine if the network fails.
  const texts = (await Promise.allSettled(LISTS.map(fetchText))).filter((r) => r.status === 'fulfilled').map((r) => r.value);
  if (!texts.length) { if (engine) return engine; throw new Error('No filter lists could be downloaded'); }
  const set = new adblock.FilterSet(false);
  for (const t of texts) set.addFilters(t);
  const fresh = new adblock.Engine(set);
  try { fs.writeFileSync(bin, Buffer.from(fresh.serialize())); } catch {}
  return fresh;
}

class BraveShield {
  static available() { return !!adblock; }
  constructor(engine) { this.engine = engine; }
  static async load(dir) { return new BraveShield(await buildEngine(dir)); }

  // Returns { cancel } or { redirectURL } or null.
  check(details, sourceUrl) {
    if (!/^https?:/i.test(details.url)) return null;
    const type = TYPES[details.resourceType] || 'other';
    if (type === 'document') return null; // never block the page itself
    let r;
    try { r = this.engine.check(details.url, sourceUrl || details.referrer || details.url, type, details.method?.toLowerCase() || 'get', true); } catch { return null; }
    if (!r) return null;
    if (r.redirect && /^data:/.test(r.redirect)) return { redirectURL: r.redirect };
    if (r.should_block) return { cancel: true };
    if (r.rewritten_url && r.rewritten_url !== details.url) return { redirectURL: r.rewritten_url };
    return null;
  }

  // Site-specific cosmetic rules for a page.
  cosmetic(url) {
    try {
      const r = this.engine.urlCosmeticResources(url);
      return { hide: r.hide_selectors || [], exceptions: r.exceptions || [], generichide: !!r.generichide };
    } catch { return { hide: [], exceptions: [], generichide: true }; }
  }

  // Generic cosmetic rules for the classes/ids actually present on the page.
  generic(classes, ids, exceptions) {
    try { return this.engine.hiddenClassIdSelectors(classes, ids, exceptions); } catch { return []; }
  }
}

module.exports = { BraveShield };
