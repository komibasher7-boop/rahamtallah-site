// Quality and search check of the finished site (dist/), offline and without AI.
//   node scripts/seo-daily.mjs --gate    before every publication: stops it when something essential is broken
//   node scripts/seo-daily.mjs --daily   once a day: repairs what can be repaired, keeps the merged stories, checks the
//                                        live site, tells the search engines, writes data/seo-report.json
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, DATA, config, readJson, writeJson, listArticles, clip, stripHtml, isNoiseTrendTerm, today } from './lib.mjs';
import { entries, twins, MERGED } from './similar.mjs';

const OUT = path.join(ROOT, 'dist'), cfg = config(), SITE = `https://${cfg.domain}`;
const daily = process.argv.includes('--daily');
const files = [];
(function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else files.push(f); } })(OUT);
const all = new Set(files.map((f) => path.relative(OUT, f)));
const has = (href) => { let p = decodeURIComponent(href.split(/[?#]/)[0]).replace(/^\//, ''); if (p === '' || p.endsWith('/')) p += 'index.html'; return all.has(p) || all.has(`${p}/index.html`); };
const unesc = (s) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

const fatal = [], issues = {}, add = (k, v) => (issues[k] ||= []).push(v);
for (const f of ['index.html', 'en/index.html', 'fr/index.html', 'news/index.html', 'live/index.html', 'live.json', 'trends/index.html', 'sitemap.xml', 'news-sitemap.xml', 'feed.xml', 'robots.txt', 'about/index.html', 'contact/index.html', 'privacy/index.html', 'terms/index.html', 'editorial/index.html', '404.html', 'CNAME', ...(cfg.adsense?.client ? ['ads.txt'] : [])]) {
  if (!all.has(f) || !fs.statSync(path.join(OUT, f)).size) fatal.push(`missing: ${f}`);
}
const titles = new Map(); let count = 0, stubs = 0, indexable = 0;
for (const f of all) {
  if (!f.endsWith('.html')) continue;
  const h = fs.readFileSync(path.join(OUT, f), 'utf8');
  if (/http-equiv="refresh"/.test(h)) { stubs++; const to = h.match(/url=([^"]+)/)?.[1] || ''; if (!has(to.replace(SITE, ''))) add('redirect to nothing', f); continue; }
  count++;
  const title = unesc(h.match(/<title>([^<]*)/)?.[1] || ''), desc = unesc(h.match(/name="description" content="([^"]*)/)?.[1] || '');
  const noindex = /name="robots" content="noindex/.test(h), lang = h.match(/<html lang="([^"]+)/)?.[1];
  if (!title) add('no title', f);
  if ((h.match(/<h1[\s>]/g) || []).length !== 1 && f !== '404.html') add('not exactly one h1', f);
  for (const m of h.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs)) try { JSON.parse(m[1]); } catch { add('broken structured data', f); }
  for (const m of h.matchAll(/(?:href|src)="(\/[^"/][^"]*|\/)"/g)) if (!has(unesc(m[1]))) add('broken internal link', `${f} → ${m[1]}`);
  if (/<img(?![^>]*\salt=)/.test(h)) add('picture without alt text', f);
  if (/>(undefined|null|NaN)</.test(h) || /\[object Object\]/.test(h)) add('leftover value in a page', f);
  if (noindex) continue;
  indexable++;
  if (desc.length < 50) add('short description', f);
  const k = `${lang}|${title}`; titles.set(k, [...(titles.get(k) || []), f]);
}
for (const l of titles.values()) if (l.length > 1 && !l.some((f) => f.startsWith('articles/index') || f.includes('/articles/index'))) add('same title', l.join(' = '));
const mb = files.reduce((n, f) => n + fs.statSync(f).size, 0) / 1048576;
if (mb > 950) fatal.push(`the site weighs ${Math.round(mb)} MB (GitHub Pages stops at 1000)`); else if (mb > 800) add('heavy site', `${Math.round(mb)} MB of 1000`);
if (count < 300) fatal.push(`only ${count} pages were built`);
if ((issues['broken internal link'] || []).length > 200) fatal.push(`${issues['broken internal link'].length} broken internal links`);

console.log(`${count} pages (${indexable} for search engines), ${stubs} redirects, ${Math.round(mb)} MB`);
for (const [k, v] of Object.entries(issues)) { console.log(`· ${k}: ${v.length}`); for (const x of v.slice(0, 5)) console.log(`    ${x}`); }

if (daily) {
  // 1. merged stories: the decisions of the build are kept, so an address never changes its destination
  const trendArts = fs.readdirSync(path.join(DATA, 'trend-articles')).filter((f) => f.endsWith('.json')).map((f) => readJson(path.join(DATA, 'trend-articles', f), null)).filter((a) => a?.slug && a.body?.ar && a.title?.ar && !isNoiseTrendTerm(a.term));
  const merged = readJson(MERGED, {}); let added = 0, fixed = 0;
  for (const [from, to] of twins(entries(listArticles(), trendArts))) if (!merged[from]) { merged[from] = { to, at: today() }; added++; }
  writeJson(MERGED, merged);
  // 2. stories without a usable description get one from their own first paragraph
  const DIR = path.join(ROOT, 'content', 'articles');
  for (const f of fs.readdirSync(DIR).filter((x) => x.endsWith('.json'))) {
    const a = readJson(path.join(DIR, f), null);
    if (!a?.body || String(a.summary || a.description || '').length >= 50) continue;
    const p = stripHtml(String(a.body).split(/\n+/).find((x) => x.length > 80 && !/^[#\-*>]/.test(x)) || '').replace(/\*\*|\[([^\]]+)\]\([^)]*\)/g, '$1');
    if (p) { a.description = clip(p, 200); writeJson(path.join(DIR, f), a); fixed++; }
  }
  // 3. the real site, as a visitor gets it
  const live = [], probe = async (p) => { const t = Date.now(); try { const r = await fetch(SITE + p, { signal: AbortSignal.timeout(20000) }); await r.arrayBuffer(); return [p, r.status, Date.now() - t]; } catch (e) { return [p, 0, Date.now() - t]; } };
  const recent = listArticles().slice(0, 15).filter((a) => has(`/articles/${a.slug}/`)).map((a) => `/articles/${a.slug}/`);
  for (const p of ['/', '/en/', '/fr/', '/live/', '/news/', '/trends/', '/ads.txt', '/robots.txt', '/sitemap.xml', '/news-sitemap.xml', ...recent]) live.push(await probe(p));
  const down = live.filter(([, s]) => s !== 200);
  // 4. search engines: every page changed in the last 26 hours (IndexNow: Bing, Yandex, Naver, Seznam). Google reads the sitemaps.
  const xml = fs.readFileSync(path.join(OUT, 'sitemap.xml'), 'utf8');
  const list = [...xml.matchAll(/<url><loc>([^<]+)<\/loc><lastmod>([^<]+)/g)].filter((m) => Date.now() - new Date(m[2]) < 26 * 3600e3).map((m) => unesc(m[1])).slice(0, 5000);
  const inow = readJson(path.join(OUT, 'indexnow.json'), {}); let sent = 0;
  if (list.length && inow.key) try { sent = (await fetch('https://api.indexnow.org/indexnow', { method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify({ ...inow, urlList: list }) })).status; } catch {}
  const report = { at: new Date().toISOString(), pages: count, indexable, redirects: stubs, mb: Math.round(mb), merged: Object.keys(merged).length, mergedToday: added, descriptionsRepaired: fixed, issues: Object.fromEntries(Object.entries(issues).map(([k, v]) => [k, { n: v.length, e: v.slice(0, 5) }])), down, averageMs: Math.round(live.reduce((n, x) => n + x[2], 0) / live.length), urlsSent: list.length, indexNow: sent };
  const F = path.join(DATA, 'seo-report.json');
  writeJson(F, { ...report, history: [{ at: report.at, pages: count, indexable, mb: report.mb, issues: Object.values(issues).reduce((n, v) => n + v.length, 0), ms: report.averageMs }, ...(readJson(F, {}).history || [])].slice(0, 60) });
  console.log(`merged +${added}, descriptions +${fixed}, live: ${live.length - down.length}/${live.length} OK in ${report.averageMs} ms, IndexNow ${sent} for ${list.length} pages`);
  for (const [p, s] of down) fatal.push(`live page ${p}: HTTP ${s}`);
}
for (const f of fatal) console.log(`::error::${f}`);
if (fatal.length) process.exitCode = 1;
