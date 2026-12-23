// Today's trending topics: Google Trends (per country), Wikipedia most read, Hacker News, new GitHub projects.
import path from 'node:path';
import { DATA, config, fetchText, fetchJson, parseFeed, xmlTag, readJson, writeJson, clip, decode, stripHtml, safeUrl, isNoiseTrendTerm } from './lib.mjs';

const cfg = config();
const file = path.join(DATA, 'trends.json');
const prev = readJson(file, {});
const nowIso = new Date().toISOString();
const out = { updated: nowIso, google: {}, googleFetched: {}, wiki: {}, hn: [], github: [] };
const STALE_MS = 24 * 3600e3;

async function google(geo) {
  const xml = await fetchText(`https://trends.google.com/trending/rss?geo=${geo}`);
  return parseFeed(xml).slice(0, 15).map((it) => ({
    title: it.title,
    traffic: stripHtml(xmlTag(it.raw, 'ht:approx_traffic')),
    news: safeUrl(decode(xmlTag(it.raw, 'ht:news_item_url'))),
    newsTitle: clip(stripHtml(xmlTag(it.raw, 'ht:news_item_title')), 140),
    picture: safeUrl(decode(xmlTag(it.raw, 'ht:picture'))),
    pubDate: it.date && !isNaN(new Date(it.date)) ? new Date(it.date).toISOString() : '',
  })).filter((x) => x.title && !isNoiseTrendTerm(x.title));
}

async function wiki(lang) {
  // Most-read articles of yesterday (UTC).
  const d = new Date(Date.now() - 864e5);
  const p = (n) => String(n).padStart(2, '0');
  const j = await fetchJson(`https://api.wikimedia.org/feed/v1/wikipedia/${lang}/featured/${d.getUTCFullYear()}/${p(d.getUTCMonth() + 1)}/${p(d.getUTCDate())}`);
  return (j.mostread?.articles || [])
    .filter((a) => !/^(Special|خاص|Spécial|Wikipedia|ويكيبيديا|Wikipédia):/.test(a.title) && !/^(Main_Page|الصفحة_الرئيسية|Wikipédia:Accueil_principal)$/.test(a.title))
    .slice(0, 12)
    .map((a) => ({ title: a.normalizedtitle || a.titles?.normalized || a.title, views: a.views, url: safeUrl(a.content_urls?.desktop?.page), extract: clip(a.extract || '', 200) }));
}

async function hn() {
  const ids = (await fetchJson('https://hacker-news.firebaseio.com/v0/topstories.json')).slice(0, 12);
  const items = await Promise.all(ids.map((id) => fetchJson(`https://hacker-news.firebaseio.com/v0/item/${id}.json`).catch(() => null)));
  return items.filter((x) => x && x.title).map((x) => ({ title: x.title, url: safeUrl(x.url) || `https://news.ycombinator.com/item?id=${x.id}`, score: x.score, comments: `https://news.ycombinator.com/item?id=${x.id}` }));
}

async function github() {
  const since = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10);
  const headers = { Accept: 'application/vnd.github+json', ...(process.env.GITHUB_TOKEN ? { Authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}) };
  const j = await fetchJson(`https://api.github.com/search/repositories?q=created:%3E${since}&sort=stars&order=desc&per_page=10`, { headers });
  return (j.items || []).map((r) => ({ title: r.full_name, url: safeUrl(r.html_url), stars: r.stargazers_count, description: clip(r.description || '', 160), language: r.language || '' }));
}

const jobs = [
  ...(cfg.trendGeos || []).map((g) => ['google', g, () => google(g)]),
  ...(cfg.wikiLangs || []).map((l) => ['wiki', l, () => wiki(l)]),
  ['hn', null, hn],
  ['github', null, github],
];
for (const [kind, key, fn] of jobs) {
  try {
    const v = await fn();
    if (key) {
      out[kind][key] = v;
      if (kind === 'google') out.googleFetched[key] = nowIso;
    } else out[kind] = v;
    console.log(`✓ ${kind}${key ? ':' + key : ''}: ${v.length}`);
  } catch (e) {
    console.log(`✗ ${kind}${key ? ':' + key : ''}: ${e.message}`);
    if (kind === 'google' && key) {
      const prevAt = prev.googleFetched?.[key] || prev.updated || '';
      const isFresh = prevAt && (Date.now() - new Date(prevAt).getTime() < STALE_MS);
      out.google[key] = isFresh ? (prev.google?.[key] || []).filter((x) => !isNoiseTrendTerm(x.title)) : [];
      if (isFresh && prevAt) out.googleFetched[key] = prevAt;
    } else if (key) out[kind][key] = prev[kind]?.[key] || [];
    else out[kind] = prev[kind] || [];
  }
}
writeJson(file, out);
