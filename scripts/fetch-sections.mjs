// Headlines for the site's sections (Sudan, Sports): public RSS feeds + Bing News searches.
// Only title, link, source, picture — every item links to the original publisher.
import path from 'node:path';
import { DATA, config, fetchText, parseFeed, readJson, writeJson, clip, hash, decode, stripHtml, safeUrl, normText } from './lib.mjs';

const cfg = config();
const file = path.join(DATA, 'sections.json');
const prev = readJson(file, {});
const KEEP_DAYS = 4;
const MAX = 80;

function bing(xml) {
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, it]) => {
    const tag = (n) => decode((new RegExp(`<${n}>([\\s\\S]*?)</${n}>`, 'i').exec(it) || [])[1] || '');
    let link = tag('link'); try { link = new URL(link).searchParams.get('url') || link; } catch {}
    const img = tag('News:Image');
    return { title: stripHtml(tag('title')), link: safeUrl(link), date: tag('pubDate'), image: img ? safeUrl(img.replace(/&amp;/g, '&')) : '', source: stripHtml(tag('News:Source')) };
  });
}

const out = {};
for (const [key, sec] of Object.entries(cfg.sections || {})) {
  const results = await Promise.allSettled((sec.feeds || []).map(async (f) => {
    const url = f.bing ? `https://www.bing.com/news/search?q=${encodeURIComponent(f.bing)}&format=rss&setmkt=${f.mkt || 'en-US'}&setlang=${(f.mkt || 'en').slice(0, 2)}` : f.url;
    const xml = await fetchText(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
    const items = f.bing ? bing(xml) : parseFeed(xml);
    return items.slice(0, 25).map((it) => {
      const d = new Date(it.date);
      if (!it.date || isNaN(d)) return null;   // never stamp undated/old items as "new"
      return {
        id: hash(it.link || it.title), title: clip(it.title, 180), link: it.link,
        source: clip(it.source || f.name, 50), lang: f.lang, image: it.image || '',
        date: d.toISOString(),
      };
    }).filter((x) => x && x.title && x.link && !/(^|\.)msn\.com/.test(new URL(x.link).hostname));
  }));
  const fresh = [];
  results.forEach((r, i) => {
    const name = sec.feeds[i].name || sec.feeds[i].bing;
    if (r.status === 'fulfilled') { fresh.push(...r.value); console.log(`✓ ${key} / ${name}: ${r.value.length}`); }
    else console.log(`✗ ${key} / ${name}: ${r.reason?.message || r.reason}`);
  });
  const cutoff = Date.now() - KEEP_DAYS * 864e5;
  const seenId = new Set(), seenTitle = new Set();
  out[key] = [...fresh, ...(prev[key] || [])].filter((x) => {
    const t = normText(x.title).slice(0, 72);
    if (seenId.has(x.id) || (t && seenTitle.has(t))) return false;
    seenId.add(x.id); if (t) seenTitle.add(t);
    const d = new Date(x.date).getTime();
    return !isNaN(d) && d > cutoff && d <= Date.now() + 36e5;
  }).sort((a, b) => b.date.localeCompare(a.date)).slice(0, MAX);
  if (!fresh.length && prev[key]?.length) out[key] = (prev[key] || []).filter((x) => new Date(x.date).getTime() > cutoff);
}
writeJson(file, { updated: new Date().toISOString(), ...out });
console.log(`sections.json: ${Object.entries(out).map(([k, v]) => `${k} ${v.length}`).join(', ')}`);
