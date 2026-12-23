// Fast offline audit: duplicate articles, noise trends, stale dates & sitemap hygiene.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, DATA, listArticles, findDuplicateArticle, isNoiseTrendTerm } from './lib.mjs';

const articles = listArticles();
const dups = [];
for (let i = 0; i < articles.length; i++) {
  const d = findDuplicateArticle(articles[i], articles.slice(i + 1), { maxDays: 4 });
  if (d) dups.push({ a: articles[i].slug, b: d.article.slug, reason: d.reason });
}

const taDir = path.join(DATA, 'trend-articles');
const tas = fs.existsSync(taDir)
  ? fs.readdirSync(taDir).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(path.join(taDir, f), 'utf8')))
  : [];
const noiseTas = tas.filter((t) => isNoiseTrendTerm(t.term));

const smPath = path.join(ROOT, 'dist', 'sitemap.xml');
const nsPath = path.join(ROOT, 'dist', 'news-sitemap.xml');
const smUrls = fs.existsSync(smPath) ? [...fs.readFileSync(smPath, 'utf8').matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]) : [];
const nsUrls = fs.existsSync(nsPath) ? [...fs.readFileSync(nsPath, 'utf8').matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]) : [];
const smDups = smUrls.length - new Set(smUrls).size;
const nsDups = nsUrls.length - new Set(nsUrls).size;

console.log(`Articles: ${articles.length} | duplicate pairs (<=4d): ${dups.length}`);
for (const d of dups) console.log(`  · ${d.a} <-> ${d.b} [${d.reason}]`);
console.log(`Trend articles: ${tas.length} | noise: ${noiseTas.length}`);
console.log(`sitemap.xml: ${smUrls.length} URLs (${smDups} dups) | news-sitemap.xml: ${nsUrls.length} URLs (${nsDups} dups)`);
if (smDups || nsDups || noiseTas.length) process.exitCode = 1;
