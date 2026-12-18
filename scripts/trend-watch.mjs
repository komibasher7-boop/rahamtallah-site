// Trend watcher (runs every ~20 min in the CI): looks at the worldwide trends just fetched and tells the
// workflow whether something NEW and big is rising that the site has not covered yet.
// Prints run=1|0 (and appends it to $GITHUB_OUTPUT). Daily cap keeps the AI quota for the full runs.
import fs from 'node:fs';
import path from 'node:path';
import { DATA, config, readJson, writeJson, today } from './lib.mjs';

const cfg = config();
const trends = readJson(path.join(DATA, 'trends.json'), {});
const STATE = path.join(DATA, 'trend-watch.json');
const st = readJson(STATE, {});
const seen = st.seen || {};
const runsToday = st.day === today() ? st.runs || 0 : 0;
const CAP = cfg.watchRunsPerDay || 24;
const traffic = (t) => { const m = String(t || '').replace(/[,\s]/g, '').match(/([\d.]+)([KM])?/i); return m ? Number(m[1]) * ({ k: 1e3, m: 1e6 }[String(m[2] || '').toLowerCase()] || 1) : 0; };

// one entry per term: countries + biggest traffic
const terms = new Map();
for (const [geo, list] of Object.entries(trends.google || {})) {
  for (const [rank, t] of (list || []).entries()) {
    const k = String(t.title || '').trim().toLowerCase();
    if (!k) continue;
    const e = terms.get(k) || { term: t.title, countries: new Set(), traffic: 0, best: 99 };
    e.countries.add(geo); e.traffic = Math.max(e.traffic, traffic(t.traffic)); e.best = Math.min(e.best, rank);
    terms.set(k, e);
  }
}
const covered = new Set();
const TA = path.join(DATA, 'trend-articles');
if (fs.existsSync(TA)) for (const f of fs.readdirSync(TA)) { const a = readJson(path.join(TA, f), {}); if (a.term) covered.add(String(a.term).toLowerCase()); }

const big = (e) => e.countries.size >= 2 || e.traffic >= (cfg.watchMinTraffic || 100000) || e.best <= 2;
const fresh = [...terms.entries()].filter(([k, e]) => big(e) && !seen[k] && !covered.has(k));
const now = new Date().toISOString();
for (const [k] of terms) if (!seen[k]) seen[k] = now;
for (const k of Object.keys(seen)) if (Date.now() - new Date(seen[k]) > 3 * 864e5) delete seen[k];   // forget after 3 days

const run = fresh.length >= (cfg.watchMinNew || 1) && runsToday < CAP;
writeJson(STATE, { day: today(), runs: runsToday + (run ? 1 : 0), lastCheck: now, lastNew: fresh.slice(0, 12).map(([, e]) => e.term), seen });
console.log(`${fresh.length} new rising trend(s)${fresh.length ? ': ' + fresh.slice(0, 8).map(([, e]) => `${e.term} [${[...e.countries].join(',')}]`).join(' · ') : ''}`);
console.log(run ? '→ writing and publishing now' : runsToday >= CAP ? `→ daily cap reached (${CAP})` : '→ nothing new to write');
if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `run=${run ? 1 : 0}\n`);
