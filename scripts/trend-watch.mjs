// Trend watcher (runs every ~20 min in the CI): looks at the worldwide trends just fetched and tells the
// workflow whether something NEW and big is rising that the site has not covered yet.
// Prints run=1|0 (and appends it to $GITHUB_OUTPUT). Daily cap keeps the AI quota for the full runs.
import fs from 'node:fs';
import path from 'node:path';
import { DATA, config, readJson, writeJson, today, listArticles, isNoiseTrendTerm, limitOf, normText, textTokens, tokenJaccard } from './lib.mjs';

const cfg = config();
const trends = readJson(path.join(DATA, 'trends.json'), {});
const STATE = path.join(DATA, 'trend-watch.json');
const st = readJson(STATE, {});
const seen = st.seen || {};
const runsToday = st.day === today() ? st.runs || 0 : 0;
const CAP = limitOf(cfg.watchRunsPerDay, 24);
const traffic = (t) => { const m = String(t || '').replace(/[,\s]/g, '').match(/([\d.]+)([KM])?/i); return m ? Number(m[1]) * ({ k: 1e3, m: 1e6 }[String(m[2] || '').toLowerCase()] || 1) : 0; };

// Never trigger on stale trend snapshots older than 24 h
if (trends.updated && Date.now() - new Date(trends.updated).getTime() > 24 * 3600e3) {
  console.log('→ trends.json is older than 24h — waiting for fresh trends');
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, 'run=0\n');
  process.exit(0);
}

// one entry per term: countries + biggest traffic
const terms = new Map();
for (const [geo, list] of Object.entries(trends.google || {})) {
  const gAt = trends.googleFetched?.[geo] || trends.updated || '';
  if (gAt && Date.now() - new Date(gAt).getTime() > 24 * 3600e3) continue;
  for (const [rank, t] of (list || []).entries()) {
    const raw = String(t.title || '').trim();
    const k = normText(raw);
    if (!k || isNoiseTrendTerm(raw)) continue;
    const e = terms.get(k) || { term: raw, countries: new Set(), traffic: 0, best: 99 };
    e.countries.add(geo); e.traffic = Math.max(e.traffic, traffic(t.traffic)); e.best = Math.min(e.best, rank);
    terms.set(k, e);
  }
}
const coveredNorm = new Set();
const coveredTokens = [];
const TA = path.join(DATA, 'trend-articles');
if (fs.existsSync(TA)) for (const f of fs.readdirSync(TA)) {
  const a = readJson(path.join(TA, f), {});
  if (a.term) { coveredNorm.add(normText(a.term)); coveredTokens.push(textTokens(a.term)); }
  if (a.title?.en) coveredTokens.push(textTokens(a.title.en));
}
for (const a of listArticles().filter((x) => Date.now() - new Date(x.published || x.date) < 14 * 864e5)) {
  if (a.topic) coveredTokens.push(textTokens(a.topic));
  if (a.title) coveredTokens.push(textTokens(a.title));
}
const isCovered = (k, raw) => {
  if (coveredNorm.has(k)) return true;
  const tok = textTokens(raw);
  if (tok.size < 2) return false;
  return coveredTokens.some((ct) => tokenJaccard(tok, ct) >= 0.65);
};

const big = (e) => e.countries.size >= 2 || e.traffic >= (cfg.watchMinTraffic || 100000) || e.best <= 2;
const nowMs = Date.now();
const fresh = [...terms.entries()].filter(([k, e]) => big(e) && !seen[k] && !isCovered(k, e.term));
const now = new Date(nowMs).toISOString();
// Keep remaining rising trends available across runs until actually covered in trend-articles/ (non-big trends stay suppressed for 14d; top batch gets a short 3h retry window in case writing stops early).
const batchCap = Number(cfg.trendArticlesPerRun || 8);
for (const [k, e] of terms) {
  if (!big(e) && !seen[k]) seen[k] = now;
}
for (const [k] of fresh.slice(0, batchCap)) {
  seen[k] = new Date(nowMs - (14 * 864e5 - 3 * 3600e3)).toISOString();
}
for (const k of Object.keys(seen)) if (nowMs - new Date(seen[k]) > 14 * 864e5) delete seen[k];

const run = cfg.autoPublish?.trendArticles !== false && fresh.length >= (cfg.watchMinNew || 1) && runsToday < CAP;
writeJson(STATE, { day: today(), runs: runsToday + (run ? 1 : 0), lastCheck: now, lastNew: fresh.slice(0, 12).map(([, e]) => e.term), seen });
console.log(`${fresh.length} new rising trend(s)${fresh.length ? ': ' + fresh.slice(0, 8).map(([, e]) => `${e.term} [${[...e.countries].join(',')}]`).join(' · ') : ''}`);
console.log(run ? '→ writing and publishing now' : runsToday >= CAP ? `→ daily cap reached (${CAP})` : '→ nothing new to write');
if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `run=${run ? 1 : 0}\n`);
