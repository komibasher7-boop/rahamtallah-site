// Which stories tell the same event, and which ones are close to each other (offline, no AI).
// - twins(): several pages about one event weaken each other in search and look like filler to a reader. One is kept
//   (newsroom story first, then the most complete), the others lead to it. NOTHING is deleted: the files stay, and
//   removing a line from data/merged.json ("keep": true) brings a page back.
// - near(): the closest stories, for "read also".
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, DATA, readJson, textTokens, canonicalUrlKey } from './lib.mjs';

const TR = path.join(ROOT, 'content', 'translations');
export const MERGED = path.join(DATA, 'merged.json');   // { "<address>": {to:"<address>", at} | {keep:true} }

/** One comparable entry per story; English texts when there are some, so Arabic, Turkish or French terms compare too. */
export function entries(articles, trendArts) {
  const out = [
    ...articles.map((a) => {
      const e = readJson(path.join(TR, a.slug, 'en.json'), null) || {};
      return { id: `articles/${a.slug}/`, main: 1, x: a, at: +new Date(a.published || a.date) || 0, title: e.title || a.title, text: `${e.title || a.title} ${e.summary || e.description || a.summary || a.description || ''}`, sources: a.sources || [], words: String(a.body || '').split(/\s+/).length };
    }),
    ...trendArts.map((a) => ({ id: `trends/${a.slug}/`, main: 0, x: a, at: +new Date(a.date) || 0, title: a.title?.en || a.title?.ar, text: `${a.title?.en || a.title?.ar} ${a.description?.en || a.description?.ar || ''}`, sources: a.sources || [], words: String(a.body?.ar || '').split(/\s+/).length })),
  ];
  const df = new Map();
  for (const e of out) { e.tok = textTokens(e.text); e.urls = new Set(e.sources.map((s) => canonicalUrlKey(s.url)).filter(Boolean)); for (const w of e.tok) df.set(w, (df.get(w) || 0) + 1); }
  for (const e of out) { e.vec = new Map([...e.tok].map((w) => [w, Math.log((out.length + 1) / df.get(w)) ** 2])); e.norm = Math.sqrt([...e.vec.values()].reduce((n, v) => n + v, 0)) || 1; }
  return out;
}
const cosine = (a, b) => { let s = 0; const [p, q] = a.vec.size < b.vec.size ? [a, b] : [b, a]; for (const [w, v] of p.vec) if (q.vec.has(w)) s += v; return s / (a.norm * b.norm); };
const shared = (a, b) => { let n = 0; for (const u of a.urls) if (b.urls.has(u)) n++; return n; };

/** Map address → address of the story that replaces it. Earlier decisions (merged.json) are always kept. */
export function twins(list, { days = 3 } = {}) {
  const saved = readJson(MERGED, {}), byId = new Map(list.map((e) => [e.id, e])), to = new Map();
  for (const [from, m] of Object.entries(saved)) if (m.to && byId.has(from) && byId.has(m.to)) to.set(from, m.to);
  const targets = new Set(to.values());
  // best first: an already chosen target, a newsroom story, the longest, the newest
  const order = [...list].sort((a, b) => targets.has(b.id) - targets.has(a.id) || b.main - a.main || b.words - a.words || b.at - a.at);
  const kept = [];
  for (const e of order) {
    if (to.has(e.id)) continue;
    if (!saved[e.id]?.keep && !targets.has(e.id)) {
      let best = null;
      for (const k of kept) {
        if (Math.abs(k.at - e.at) > days * 864e5) continue;
        const s = cosine(e, k), n = shared(e, k);
        // the same event: nearly the same words, or close words AND a common source
        if ((s >= 0.6 || (s >= 0.42 && n >= 1) || (s >= 0.3 && n >= 3)) && s > (best?.s || 0)) best = { s, id: k.id };
      }
      if (best) { to.set(e.id, best.id); continue; }
    }
    kept.push(e);
  }
  return to;
}
/** address → the closest other stories (never the same event twice). */
export function near(list, n = 6) {
  const out = new Map(), now = Date.now();
  for (const e of list) {
    const top = [];
    for (const o of list) {
      if (o === e) continue;
      const s = cosine(e, o) + (o.x.category === e.x.category ? 0.05 : 0) - Math.min(0.08, (now - o.at) / 864e5 / 300);
      if (s > 0.06) top.push([s, o]);
    }
    out.set(e.id, top.sort((a, b) => b[0] - a[0]).slice(0, n).map(([, o]) => o));
  }
  return out;
}
