// Collects tech headlines from public RSS feeds (title, link, short summary only — always linking to the source).
import path from 'node:path';
import { DATA, config, fetchText, parseFeed, readJson, writeJson, clip, hash } from './lib.mjs';

const cfg = config();
const feeds = cfg.newsFeeds || [];
const file = path.join(DATA, 'news.json');
const prev = readJson(file, { items: [] });
const KEEP_DAYS = 7;
const MAX = 160;

const results = await Promise.allSettled(feeds.map(async (f) => {
  const xml = await fetchText(f.url);
  return parseFeed(xml).slice(0, 25).map((it) => ({
    id: hash(it.link || it.title),
    title: clip(it.title, 180),
    link: it.link,
    source: f.name,
    lang: f.lang,
    summary: clip(it.summary, 260),
    image: it.image,
    date: (() => { const d = new Date(it.date); return isNaN(d) ? new Date().toISOString() : d.toISOString(); })(),
  })).filter((x) => x.title && x.link);
}));

const fresh = [];
results.forEach((r, i) => {
  if (r.status === 'fulfilled') { fresh.push(...r.value); console.log(`✓ ${feeds[i].name}: ${r.value.length}`); }
  else console.log(`✗ ${feeds[i].name}: ${r.reason?.message || r.reason}`);
});

const cutoff = Date.now() - KEEP_DAYS * 864e5;
const byId = new Map();
for (const it of [...fresh, ...(prev.items || [])]) if (!byId.has(it.id)) byId.set(it.id, it);
const items = [...byId.values()]
  .filter((x) => new Date(x.date).getTime() > cutoff && new Date(x.date).getTime() <= Date.now() + 36e5)
  .sort((a, b) => b.date.localeCompare(a.date))
  .slice(0, MAX);

if (!fresh.length && prev.items?.length) { console.log('No feed answered; keeping previous news.'); process.exit(0); }
writeJson(file, { updated: new Date().toISOString(), items });
console.log(`news.json: ${items.length} items`);
