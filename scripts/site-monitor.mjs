// Watches the live site and repairs only what is safe and reversible. Zero dependencies, no AI.
//   node scripts/site-monitor.mjs                     check the live site, print the report, change nothing
//   node scripts/site-monitor.mjs --fix               also repair (used by .github/workflows/monitor.yml)
//   node scripts/site-monitor.mjs --daily             also check every moved address and send the daily summary
//   node scripts/site-monitor.mjs --approve <id>      the owner accepts a proposed bigger change
//   node scripts/site-monitor.mjs --undo <id>         takes back a repair written in log.jsonl
// State, log, backups and messages live in MONITOR_DIR (the "monitor" branch in the cloud), never in the site.
// Keys are never in the code: environment variables, or the file ~/.config/site-monitor/config.env (KEY=value lines):
//   TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID   optional: send at once from here (otherwise the phone's bot delivers outbox.json)
//   GSC_KEY_FILE or GSC_KEY_JSON            optional: Search Console service account; GSC_SITE (default sc-domain:<domain>)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(process.env.MONITOR_ROOT || path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
const args = process.argv.slice(2), has = (a) => args.includes(a), val = (a) => (has(a) ? String(args[args.indexOf(a) + 1] || '') : '');
const envFile = process.env.MONITOR_CONFIG || path.join(os.homedir(), '.config', 'site-monitor', 'config.env');
const fileEnv = fs.existsSync(envFile) ? Object.fromEntries(fs.readFileSync(envFile, 'utf8').split('\n').map((l) => l.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/)).filter(Boolean).map((m) => [m[1], m[2].replace(/^(["'])(.*)\1$/, '$2')])) : {};
const env = (k, d = '') => process.env[k] || fileEnv[k] || d;
const DIR = path.resolve(env('MONITOR_DIR', path.join(os.homedir(), '.cache', 'site-monitor')));
const read = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const save = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 1) + '\n'); };
const cfg = read(path.join(ROOT, 'config.json'), {});
const SITE = env('MONITOR_SITE', `https://${cfg.domain}`).replace(/\/$/, ''), HOST = new URL(SITE).host;
const LIMITS = { autoRedirects: 20, dropPct: 30, staleHours: 24, republishGapH: 3, slowMs: 5000, minWords: 300, ...(cfg.monitor || {}) };
const STATE = path.join(DIR, 'state.json'), LOG = path.join(DIR, 'log.jsonl'), OUTBOX = path.join(DIR, 'outbox.json');
const MOVED = path.join(ROOT, 'data', 'moved.json'), REMOVED = path.join(ROOT, 'data', 'removed.json');
const now = () => new Date().toISOString();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const un = (s) => String(s || '').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const short = (u) => { try { return decodeURI(u.replace(SITE, '')) || '/'; } catch { return u; } };

// ---------- reading the live site ----------
async function get(u, tries = 3) {
  const t = Date.now();
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(u, { redirect: 'manual', headers: { 'user-agent': 'rahamtallah-monitor/1.0' }, signal: AbortSignal.timeout(20000) });
      const body = await r.text();
      if (r.status < 500 || i >= tries) return { st: r.status, body, h: r.headers, ms: Date.now() - t };
    } catch { if (i >= tries) return { st: 0, body: '', h: new Headers(), ms: Date.now() - t }; }
    await sleep(1500 * i);
  }
}
async function pool(list, n, fn) { const q = [...list]; await Promise.all(Array.from({ length: n }, async () => { while (q.length) await fn(q.shift()); })); }
export function readPage(html) {
  const metas = [...html.matchAll(/<meta[^>]+name=["'](?:robots|googlebot)["'][^>]*>/gi)].map((m) => m[0]).join(' ');
  const main = html.match(/<div class="prose[^"]*">([\s\S]*?)(?:<section class="sources"|<\/article>)/)?.[1] || '';
  const text = main.replace(/<(script|style|aside)[\s\S]*?<\/\1>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  return {
    title: un(html.match(/<title>([^<]*)/)?.[1]).trim(),
    words: text ? text.split(' ').length : 0,
    text,
    noindex: /noindex/i.test(metas),
    canonical: un(html.match(/<link rel="canonical" href="([^"]*)/)?.[1]),
    alts: Object.fromEntries([...html.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)"/g)].map((m) => [m[1], un(m[2])])),
    refresh: un(html.match(/http-equiv="refresh" content="0;\s*url=([^"]+)/i)?.[1]),
    links: [...html.replace(/<script[\s\S]*?<\/script>/g, '').matchAll(/<a\s[^>]*?href="([^"]+)"/g)].map((m) => un(m[1])),
  };
}
const locs = (xml) => [...xml.matchAll(/<url>\s*<loc>([^<]+)/g)].map((m) => un(m[1]));

/** Every problem: { k: kind, u: address, d: detail }. */
async function check({ prev, full }) {
  const problems = [], add = (k, u, d = '') => problems.push({ k, u, d });
  const stats = { pages: 0, sitemap: 0, moved: 0, ms: 0 };
  // 1. the site answers, over HTTPS, on one address
  const must = ['/', '/en/', '/fr/', '/news/', '/trends/', '/about/', '/contact/', '/privacy/', '/terms/', '/editorial/', ...(cfg.adsense?.client ? ['/ads.txt'] : [])];
  const times = [];
  await pool(must, 6, async (p) => { const r = await get(SITE + p); times.push(r.ms); if (r.st !== 200) add('down', SITE + p, `HTTP ${r.st}`); if (p === '/') stats.built = r.h.get('last-modified'); });
  stats.ms = Math.round(times.reduce((a, b) => a + b, 0) / times.length);
  if (problems.length === must.length) return { problems: [{ k: 'site-down', u: SITE, d: problems[0].d }], stats, sitemap: prev.sitemap || [] };
  if (stats.ms > LIMITS.slowMs) add('slow', SITE, `${stats.ms} ms`);
  if (stats.built && Date.now() - new Date(stats.built) > LIMITS.staleHours * 36e5) add('stale', SITE, stats.built);
  if (SITE.startsWith('https:')) for (const u of [`http://${HOST}/`, `https://www.${HOST}/`]) { const r = await get(u); if (![301, 308].includes(r.st) || r.h.get('location') !== `${SITE}/`) add('host-redirect', u, `HTTP ${r.st} → ${r.h.get('location') || '-'}`); }
  // 2. robots.txt and the sitemaps
  const robots = await get(`${SITE}/robots.txt`);
  if (robots.st !== 200) add('robots', `${SITE}/robots.txt`, `HTTP ${robots.st}`);
  else {
    if (/^\s*Disallow:\s*\S/im.test(robots.body)) add('robots', `${SITE}/robots.txt`, robots.body.match(/^\s*Disallow:.*$/im)[0].trim());
    if (!robots.body.includes(`${SITE}/sitemap.xml`)) add('robots', `${SITE}/robots.txt`, 'no Sitemap line');
  }
  const sm = await get(`${SITE}/sitemap.xml`), ns = await get(`${SITE}/news-sitemap.xml`);
  const list = [...new Set(locs(sm.body))], inMap = new Set(list), newsList = locs(ns.body);
  stats.sitemap = list.length;
  if (sm.st !== 200 || !list.length || !/<\/urlset>\s*$/.test(sm.body)) add('sitemap', `${SITE}/sitemap.xml`, sm.st === 200 ? 'empty or cut' : `HTTP ${sm.st}`);
  if (ns.st !== 200 || !/<\/urlset>\s*$/.test(ns.body)) add('sitemap', `${SITE}/news-sitemap.xml`, `HTTP ${ns.st}`);
  for (const u of list) if (/\/search\/|[?&]q=/.test(u)) add('search-in-sitemap', u);
  const before = prev.sitemap || [];
  // 3. every page that search engines are offered, and every internal link
  const P = new Map(), from = new Map(), queue = [];
  const push = (u, src) => {
    let x; try { x = new URL(u, src); } catch { return; }
    if (x.host !== HOST || !/^https?:$/.test(x.protocol) || /\/assets\/|\.[a-z0-9]{2,12}$/i.test(x.pathname)) return;
    x.hash = ''; x.search = ''; const k = x.href;
    if (!from.has(k)) { from.set(k, src); queue.push(k); }
  };
  for (const u of [`${SITE}/`, ...list, ...newsList]) push(u, `${SITE}/sitemap.xml`);
  let busy = 0;
  await Promise.all(Array.from({ length: 12 }, async () => {
    while (queue.length || busy) {
      const u = queue.shift(); if (!u) { await sleep(20); continue; }
      busy++;
      try { const r = await get(u); const p = { st: r.st, loc: r.h.get('location'), xr: r.h.get('x-robots-tag') || '', ...readPage(r.body) }; P.set(u, p); if (P.size < 6000 && !p.refresh) for (const l of p.links) push(l, u); delete p.links; } finally { busy--; }
    }
  }));
  stats.pages = P.size;
  for (const [u, p] of P) {
    if (p.st === 404 || p.st === 410) add('404', u, `← ${short(from.get(u))}`);
    else if (p.st >= 300 && p.st < 400) add('link-redirect', u, `→ ${p.loc} ← ${short(from.get(u))}`);
    else if (p.st !== 200) add('down', u, `HTTP ${p.st}`);
    else if (p.refresh && !inMap.has(u)) add('link-redirect', u, `→ ${short(p.refresh)} ← ${short(from.get(u))}`);
  }
  for (const u of list) {
    const p = P.get(u); if (!p || p.st !== 200) continue;
    if (p.refresh) { add('sitemap-redirect', u, `→ ${short(p.refresh)}`); continue; }
    if (p.noindex || /noindex/i.test(p.xr)) { add('noindex', u); continue; }
    if (p.canonical !== u) add('canonical', u, p.canonical || '-');
    for (const [l, x] of Object.entries(p.alts)) {
      if (l === 'x-default') continue;
      const y = P.get(x);
      if (!y || y.st !== 200 || y.noindex || y.refresh || y.alts[l] !== x || !Object.values(y.alts).includes(u)) add('hreflang', u, `${l} → ${short(x)}`);
    }
  }
  // content quality of the stories offered to search engines: short ones and copies are reported, never filled in
  const seenTitle = new Map(), seenText = new Map();
  for (const u of list) {
    const p = P.get(u); if (!p || p.st !== 200 || p.noindex || !storyOf(u) || storyOf(u).startsWith('topics/')) continue;
    if (p.words && p.words < LIMITS.minWords) add('thin', u, `${p.words} كلمة`);
    for (const [seen, key] of [[seenTitle, p.title], [seenText, p.text]]) {
      if (!key) continue;
      if (seen.has(key)) { if (!problems.some((x) => x.k === 'duplicate' && x.u === u)) add('duplicate', u, `= ${short(seen.get(key))}`); } else seen.set(key, u);
    }
  }
  // the main pages must stay open to search engines, the internal search must stay out
  for (const p of ['/', '/en/', '/fr/', '/news/', '/en/news/', '/fr/news/']) if (P.get(SITE + p)?.noindex && !inMap.has(SITE + p)) add('noindex', SITE + p);
  await pool(['/search/', '/en/search/', '/fr/search/'], 3, async (p) => { const r = await get(SITE + p); if (r.st === 200 && !readPage(r.body).noindex) add('search-open', SITE + p); });
  // 4. addresses that search engines knew an hour ago still lead somewhere (unless intentionally deleted to 410 in removed.json)
  const rem = read(REMOVED, {});
  let held = 0;
  await pool(before.filter((u) => !inMap.has(u)), 12, async (u) => {
    const s = storyOf(u);
    if (s && rem[s]) { held++; return; }
    const p = P.get(u);
    if (p) { if (p.st === 200 && p.noindex) held++; return; }
    const r = await get(u); if (r.st === 404) add('404', u, 'was in the sitemap'); else if (r.st === 200 && readPage(r.body).noindex) held++;
  });
  const expected = before.length - held;
  if (list.length && expected > 50 && list.length < expected * (1 - LIMITS.dropPct / 100)) add('sitemap-drop', `${SITE}/sitemap.xml`, `${before.length} → ${list.length}`);
  // 5. moved addresses: all of them once a day, a different part at each other visit
  const moved = Object.entries(read(MOVED, {})), part = full ? moved : moved.filter((_, i) => i % 24 === new Date().getUTCHours());
  const target = new Map();
  await pool(part, 12, async ([f]) => {
    stats.moved++;
    const u = `${SITE}/${f}`, r = await get(u); if (r.st === 404) return add('404', u, 'moved.json');
    const to = readPage(r.body).refresh; if (!to) return;
    if (!target.has(to)) target.set(to, get(to).then((x) => (x.st !== 200 ? `HTTP ${x.st}` : readPage(x.body).refresh ? 'chain' : '')));
    const bad = await target.get(to); if (bad) add('moved-broken', u, `→ ${short(to)} (${bad})`);
  });
  return { problems, stats, sitemap: list.length ? list : before };
}

// ---------- Search Console (optional) ----------
export function jwt(key, scope, at = Math.floor(Date.now() / 1000)) {
  const b = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const body = `${b({ alg: 'RS256', typ: 'JWT' })}.${b({ iss: key.client_email, scope, aud: key.token_uri || 'https://oauth2.googleapis.com/token', iat: at, exp: at + 3000 })}`;
  return `${body}.${crypto.sign('RSA-SHA256', Buffer.from(body), key.private_key).toString('base64url')}`;
}
async function searchConsole(sitemap) {
  const raw = env('GSC_KEY_JSON') || (env('GSC_KEY_FILE') && fs.existsSync(env('GSC_KEY_FILE')) ? fs.readFileSync(env('GSC_KEY_FILE'), 'utf8') : '');
  if (!raw) return null;
  try {
    const key = JSON.parse(raw), site = env('GSC_SITE', `sc-domain:${HOST}`);
    const tok = await (await fetch(key.token_uri || 'https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt(key, 'https://www.googleapis.com/auth/webmasters.readonly') }), signal: AbortSignal.timeout(20000) })).json();
    if (!tok.access_token) throw new Error(tok.error || 'no token');
    const day = Math.floor(Date.now() / 864e5), n = 40, urls = Array.from({ length: Math.min(n, sitemap.length) }, (_, i) => sitemap[(day * n + i) % sitemap.length]);
    const states = {};
    for (const u of urls) {
      const r = await (await fetch('https://searchconsole.googleapis.com/v1/urlInspection/index:inspect', { method: 'POST', headers: { authorization: `Bearer ${tok.access_token}`, 'content-type': 'application/json' }, body: JSON.stringify({ inspectionUrl: u, siteUrl: site }), signal: AbortSignal.timeout(30000) })).json();
      if (r.error) throw new Error(r.error.status || r.error.message);
      const s = r.inspectionResult?.indexStatusResult?.coverageState || 'unknown'; states[s] = (states[s] || 0) + 1;
    }
    return { checked: urls.length, states };
  } catch (e) { return { error: String(e.message).slice(0, 120) }; }
}

// ---------- repairs ----------
const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const DRY = process.env.MONITOR_DRY === '1';   // tests: commits stay local, nothing is started
const publish = () => { if (!DRY) execFileSync('gh', ['workflow', 'run', 'publish.yml', '--ref', 'main'], { cwd: ROOT, stdio: 'pipe' }); };
function commit(message, files) {
  git('add', '-A', '--', ...files);
  try { git('diff', '--cached', '--quiet'); return ''; } catch { /* something changed */ }
  git('-c', 'user.name=site-monitor', '-c', 'user.email=site-bot@users.noreply.github.com', 'commit', '-q', '-m', `${message} [skip ci]`);
  if (!DRY) for (let i = 1; ; i++) try { git('pull', '-q', '--rebase'); git('push', '-q', 'origin', 'HEAD:main'); break; } catch (e) { if (i >= 3) throw e; }
  return git('rev-parse', 'HEAD');
}
const backup = (id, f) => { const to = path.join(DIR, 'backups', `${id}-${path.basename(f)}`); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(f, to); return path.basename(to); };
const note = (e) => { fs.mkdirSync(DIR, { recursive: true }); fs.appendFileSync(LOG, JSON.stringify({ at: now(), ...e }) + '\n'); };
const newId = () => crypto.randomBytes(3).toString('hex');
/** "https://…/fr/trends/x-1/" → "trends/x-1/" ; '' when it is not one of our stories (such an address is only reported). */
export const storyOf = (u) => new URL(u).pathname.match(/^\/(?:[a-z]{2}\/)?((?:articles|trends|topics)\/[^/]+\/)$/)?.[1] || '';
const sectionOf = (from) => (from.startsWith('trends/') ? 'trends/' : 'news/');

function addRedirects(stories, langs) {
  const id = newId(), file = backup(id, MOVED), all = read(MOVED, {});
  for (const s of stories) all[s] = { to: sectionOf(s), langs: [...new Set(['ar', 'en', 'fr', ...(langs[s] || [])])], at: now().slice(0, 10) };
  fs.writeFileSync(MOVED, JSON.stringify(all, null, 2) + '\n');
  const sha = commit(`Monitor: ${stories.length} missing pages now lead to their section`, ['data/moved.json']);
  publish();
  note({ id, action: 'redirects', stories, backup: file, commit: sha });
  return { id, text: `تحويل ${stories.length} من الصفحات المفقودة إلى قسمها` };
}
function repair(problems, state) {
  const done = [], pending = state.pending ||= [];
  const propose = (type, why, data) => { if (!pending.some((p) => p.type === type)) pending.push({ id: newId(), type, why, data, at: now(), told: false }); };
  // a) generated files or pages are missing or old: put the last version online again
  const lost = problems.filter((p) => ['site-down', 'down', 'robots', 'sitemap', 'stale', 'search-in-sitemap'].includes(p.k));
  if (lost.length && Date.now() - new Date(state.republished || 0) > LIMITS.republishGapH * 36e5) {
    const id = newId(); publish(); state.republished = now(); note({ id, action: 'republish', why: lost.slice(0, 5) });
    done.push({ id, text: 'إعادة نشر آخر نسخة سليمة من الموقع' });
  }
  // b) stories that disappeared unexpectedly: their address leads to the section (skip intentionally deleted 410 pages)
  const known = read(MOVED, {}), rem = read(REMOVED, {}), langs = {}, stories = new Set();
  for (const p of problems.filter((x) => x.k === '404')) {
    const s = storyOf(p.u); if (!s || known[s] || rem[s] || ['articles', 'trends'].some((d) => fs.existsSync(path.join(ROOT, d === 'articles' ? 'content/articles' : 'data/trend-articles', `${s.split('/')[1]}.json`)))) continue;
    stories.add(s); const l = new URL(p.u).pathname.match(/^\/([a-z]{2})\//)?.[1]; if (l) (langs[s] ||= []).push(l);
  }
  if (stories.size > LIMITS.autoRedirects) propose('redirects', `تحويل ${stories.size} صفحة مفقودة إلى أقسامها`, { stories: [...stories], langs });
  else if (stories.size) done.push(addRedirects([...stories], langs));
  // c) a change of the code broke many pages: only the owner decides to go back
  const wide = problems.filter((p) => ['noindex', 'canonical', 'hreflang', 'search-open'].includes(p.k)).length;
  if (problems.some((p) => p.k === 'sitemap-drop') || wide > 20) {
    if (state.good && state.good !== git('rev-parse', 'HEAD')) propose('rollback', `إرجاع كود الموقع إلى آخر نسخة سليمة (${state.good.slice(0, 7)})، المقالات لا تتغير`, { sha: state.good });
  }
  return done;
}
/** Stories of the last 3 days that pass the automatic check: auto-publish when enabled, else wait for owner review. Also enforces permanent weak-page pruning (backup first to MyApps private repo, then delete). */
async function reviewQueue(state) {
  const gate = path.join(ROOT, 'data', 'quality.json');
  const g0 = read(gate, {});
  const { audit, autoPublishGate } = await import(pathToFileURL(path.join(ROOT, 'scripts', 'quality.mjs')).href);
  const { listArticles } = await import(pathToFileURL(path.join(ROOT, 'scripts', 'lib.mjs')).href);

  // Permanent rule: detect any weak/duplicate/noindex pages that appeared later; back up to MyApps private repo first, then delete
  const pruneScript = path.join(ROOT, 'scripts', 'prune-weak.mjs');
  if (!DRY && fs.existsSync(pruneScript)) {
    const { classifySite, runAutoPrune } = await import(pathToFileURL(pruneScript).href);
    const plan = classifySite({ root: ROOT, gateFile: gate });
    if (plan.deleted.length > 0) {
      const myappsGit = path.join(os.homedir(), 'MyApps', '.git');
      if (fs.existsSync(myappsGit)) {
        try {
          await runAutoPrune({ root: ROOT, notify: false, pushSite: true });
        } catch (e) {
          await tell(`⚠️ تعذّر النسخ الاحتياطي أو الحذف التلقائي لـ ${plan.deleted.length} صفحة ضعيفة (لم يُحذف شيء): ${String(e.message).slice(0, 180)}`, 'alert');
        }
      } else {
        // Running in cloud CI without local MyApps clone: hold immediately as noindex and signal phone relay to backup+delete
        const f = path.join(ROOT, 'data', 'quality.json');
        const g = read(f, {});
        g.approved ||= {}; g.held ||= {};
        let heldChanged = false;
        for (const it of plan.deleted) {
          if (g.approved[it.id]) { delete g.approved[it.id]; heldChanged = true; }
          if (!g.held[it.id]) { g.held[it.id] = `weak-pending-prune:${it.reasons[0] || 'weak'}`; heldChanged = true; }
        }
        if (heldChanged) {
          fs.writeFileSync(f, JSON.stringify(g, null, 2) + '\n');
          const sha = commit(`Monitor: hold ${plan.deleted.length} weak page(s) pending MyApps backup & deletion`, ['data/quality.json']);
          if (sha) publish();
        }
        const sig = plan.deleted.map((d) => d.id).sort().join(',');
        if (state.lastWeakSig !== sig) {
          state.lastWeakSig = sig;
          await tell(`⚠️ رصد المراقب ${plan.deleted.length} صفحة ضعيفة جديدة (أُوقفت مؤقتاً بـ noindex بانتظار النسخ الاحتياطي في MyApps ثم الحذف):\n${plan.deleted.slice(0, 5).map((d) => `• ${d.id} (${d.reasons.join(', ')})`).join('\n')}`, 'weak-prune-needed');
        }
      }
    }
  }

  if (g0.gate !== 'approved') return;
  const since = new Date(Date.now() - 3 * 864e5).toISOString().slice(0, 10);
  if (g0.autoPublish?.enabled === true) {
    const recent = listArticles().filter((a) => String(a.published || a.date).slice(0, 10) >= since && !g0.approved?.[ `articles/${a.slug}/` ] && !g0.held?.[ `articles/${a.slug}/` ]);
    let opened = 0;
    for (const a of recent) {
      const res = await autoPublishGate(a);
      if (res.status === 'published') opened++;
    }
    if (opened > 0) {
      const sha = commit(`Monitor: ${opened} article(s) auto-published by quality gate`, ['data/quality.json', 'data/auto-publish-log.json']);
      if (sha) publish();
      note({ id: newId(), action: 'auto-publish', count: opened, commit: sha });
    }
    state.pending = (state.pending || []).filter((p) => p.type !== 'publish-stories');
    return;
  }
  const wait = audit().filter((s) => s.class === 'strong' && s.at >= since && s.id.startsWith('articles/') && !g0.approved?.[s.id] && !g0.held?.[s.id]).slice(0, 10);
  const pending = (state.pending ||= []), old = pending.find((p) => p.type === 'publish-stories');
  if (old && wait.length && wait.every((s) => old.data.ids.includes(s.id))) return;
  state.pending = pending.filter((p) => p !== old);
  if (wait.length) state.pending.push({ id: newId(), type: 'publish-stories', at: now(), told: false, data: { ids: wait.map((s) => s.id) },
    why: `${wait.length} مقالات جديدة اجتازت الفحص الآلي. اقرأها قبل فتحها للبحث:\n${wait.map((s) => `   - ${s.title}\n     ${SITE}/${s.id}`).join('\n')}` });
}
function approve(id, state) {
  const p = (state.pending || []).find((x) => x.id === id);
  if (!p) return `لا يوجد طلب بالرقم ${id}، ربما نُفّذ أو انتهى.`;
  state.pending = state.pending.filter((x) => x !== p);
  if (p.type === 'publish-stories') {
    const f = path.join(ROOT, 'data', 'quality.json'), copy = backup(id, f), g = read(f, {});
    for (const s of p.data.ids) (g.approved ||= {})[s] = { at: now().slice(0, 10), by: 'owner' };
    fs.writeFileSync(f, JSON.stringify(g, null, 2) + '\n');
    const sha = commit(`Monitor: ${p.data.ids.length} stories opened to search, accepted by the owner`, ['data/quality.json']);
    publish(); note({ id, action: 'publish-stories', stories: p.data.ids, backup: copy, commit: sha });
    return `✅ فُتحت ${p.data.ids.length} مقالات للبحث. للتراجع: /site undo ${id}`;
  }
  if (p.type === 'redirects') { const r = addRedirects(p.data.stories, p.data.langs || {}); return `✅ ${r.text}. للتراجع: /site undo ${r.id}`; }
  if (p.type === 'rollback') {
    const CODE = ['scripts', 'config.json'], f = backup(id, path.join(ROOT, 'config.json')), was = git('rev-parse', 'HEAD');
    const mon = fs.readFileSync(fileURLToPath(import.meta.url));   // the monitor itself never goes back
    git('checkout', p.data.sha, '--', ...CODE); fs.writeFileSync(path.join(ROOT, 'scripts', 'site-monitor.mjs'), mon);
    const sha = commit(`Monitor: code back to ${p.data.sha.slice(0, 7)}, accepted by the owner`, CODE);
    if (sha) publish();
    note({ id, action: 'rollback', from: was, to: p.data.sha, backup: f, commit: sha });
    return `✅ رجع كود الموقع إلى ${p.data.sha.slice(0, 7)}. للتراجع: /site undo ${id}`;
  }
  return 'نوع غير معروف';
}
function undo(id) {
  const e = fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).find((x) => x.id === id && x.commit) : null;
  if (!e) return `لا يوجد تعديل بالرقم ${id} يمكن التراجع عنه.`;
  git('-c', 'user.name=site-monitor', '-c', 'user.email=site-bot@users.noreply.github.com', 'revert', '--no-edit', e.commit);
  if (!DRY) { git('pull', '-q', '--rebase'); git('push', '-q', 'origin', 'HEAD:main'); }
  publish(); note({ id: newId(), action: 'undo', of: id });
  return `↩️ أُلغي التعديل ${id} وأُعيد النشر.`;
}

// ---------- report ----------
const NAMES = {
  'site-down': 'الموقع لا يفتح', down: 'صفحات لا تفتح', slow: 'الموقع بطيء', stale: 'الموقع لم يُحدَّث منذ مدة', 'host-redirect': 'تحويل http أو www لا يعمل', robots: 'مشكلة في robots.txt', sitemap: 'مشكلة في sitemap',
  'search-in-sitemap': 'صفحة بحث داخل sitemap', 'sitemap-drop': 'انخفاض كبير في عدد صفحات sitemap', 404: 'صفحات مفقودة (404)', 'link-redirect': 'روابط داخلية تمر بتحويل', 'sitemap-redirect': 'تحويلات داخل sitemap',
  noindex: 'noindex غير مقصود', canonical: 'canonical خاطئ', hreflang: 'hreflang خاطئ', 'search-open': 'صفحة البحث مفتوحة للفهرسة', 'moved-broken': 'تحويل إلى صفحة لا تعمل', thin: 'صفحات قصيرة مفتوحة للبحث', duplicate: 'صفحات مكررة مفتوحة للبحث',
};
export function reportText({ problems, stats, done = [], pending = [], gsc = null, solved = [] }) {
  const by = new Map(); for (const p of problems) by.set(p.k, [...(by.get(p.k) || []), p]);
  const L = [problems.length ? `⚠️ ${HOST}: ${problems.length} مشكلة` : `✅ ${HOST}: لا مشاكل`];
  L.push(`فُحصت ${stats.pages} صفحة، منها ${stats.sitemap} في sitemap، و${stats.moved} عنوان قديم. متوسط الاستجابة ${stats.ms} مللي ثانية.`);
  for (const [k, l] of by) { L.push('', `• ${NAMES[k] || k}: ${l.length}`); for (const p of l.slice(0, 3)) L.push(`   ${short(p.u)}${p.d ? ` (${p.d})` : ''}`); }
  if (solved.length) L.push('', `✔️ انتهت: ${solved.map((k) => NAMES[k] || k).join('، ')}`);
  if (done.length) L.push('', '🔧 إصلاح تلقائي:', ...done.map((d) => `• ${d.text} (رقم ${d.id})`));
  if (pending.length) L.push('', '🔐 بانتظار موافقتك:', ...pending.map((p) => `• ${p.why}\n   للموافقة: /site approve ${p.id}`));
  if (gsc) L.push('', gsc.error ? `Search Console: تعذّر الاتصال (${gsc.error})` : `Search Console، عيّنة ${gsc.checked}: ${Object.entries(gsc.states).map(([k, n]) => `${k} ${n}`).join('، ')}`);
  return L.join('\n').slice(0, 3800);
}
/** Faults that stop the site or its publication; everything else stays in the report, unsent. */
const BLOCKING = ['site-down', 'down', 'stale', 'sitemap-drop', 'robots', 'noindex', 'repair-failed'];
// only these reach the chat by themselves; 'daily' and 'info' are kept for /site check
const PUSHED = ['alert', 'answer'];
async function tell(text, kind) {
  const box = read(OUTBOX, []), m = { id: `${Date.now()}-${newId()}`, at: now(), kind, text, sent: false };
  const token = env('TELEGRAM_BOT_TOKEN'), chat = env('TELEGRAM_CHAT_ID');
  if (token && chat && PUSHED.includes(kind)) try { m.sent = (await fetch(`${env('TELEGRAM_API', 'https://api.telegram.org')}/bot${token}/sendMessage`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat_id: chat, text, disable_web_page_preview: true }), signal: AbortSignal.timeout(20000) })).ok; } catch { /* the phone delivers it */ }
  save(OUTBOX, [...box, m].slice(-30));
}

async function main() {
  const state = read(STATE, {});
  if (has('--autopublish')) {
    const mode = val('--autopublish').toLowerCase();
    const { setAutoPublish, readGate } = await import(pathToFileURL(path.join(ROOT, 'scripts', 'quality.mjs')).href);
    let text;
    if (mode === 'on' || mode === 'off') {
      const cfgAp = setAutoPublish(mode === 'on');
      const sha = commit(`Monitor: auto-publish ${mode}`, ['data/quality.json']);
      if (sha) publish();
      text = cfgAp.enabled
        ? (Number(cfgAp.maxPerDay ?? 0) > 0
          ? `✅ تم تفعيل النشر التلقائي (بحد أقصى ${cfgAp.maxPerDay} مقالات قوية يومياً).`
          : '✅ تم تفعيل النشر التلقائي (بلا حد يومي — يُنشر كل مقال قوي وأصيل يجتاز بوابة الجودة).')
        : '⏸️ تم إيقاف النشر التلقائي — ستبقى المقالات الجديدة كمسودات بانتظار موافقتك.';
    } else {
      const cur = readGate();
      text = `حالة النشر التلقائي: ${cur.autoPublish?.enabled ? 'مفعّل ✅' : 'متوقف ⏸️'} (${Number(cur.autoPublish?.maxPerDay ?? 0) > 0 ? `الحد اليومي: ${cur.autoPublish.maxPerDay}` : 'بلا حد يومي — حسب الجودة'})`;
    }
    console.log(text); await tell(text, 'answer'); return;
  }
  if (has('--hold')) {
    const target = val('--hold');
    const { holdArticle } = await import(pathToFileURL(path.join(ROOT, 'scripts', 'quality.mjs')).href);
    const res = holdArticle(target, 'owner-hold');
    const sha = commit(`Monitor: hold ${res.id} (back to draft)`, ['data/quality.json']);
    if (sha) publish();
    const text = `↩️ تم سحب المقال إلى المسودة (noindex): ${res.id}`;
    console.log(text); await tell(text, 'answer'); return;
  }
  if (has('--approve') || has('--undo')) {
    let text; try { text = has('--approve') ? approve(val('--approve'), state) : undo(val('--undo')); } catch (e) { text = `❌ لم يُنفّذ الطلب: ${String(e.stderr || e.message).slice(0, 200)}`; process.exitCode = 1; }
    console.log(text); save(STATE, state); await tell(text, 'answer'); return;
  }
  const daily = has('--daily') || (has('--fix') && state.dailyDay !== now().slice(0, 10) && new Date().getUTCHours() >= 6);
  let r = await check({ prev: state, full: daily });
  if (r.problems.length) {   // a publication may be under way: only what is still there a moment later counts
    await sleep(Number(env('MONITOR_RECHECK_MS', '90000')));
    const again = await check({ prev: state, full: daily }), key = (p) => `${p.k}|${p.u}`, first = new Set(r.problems.map(key));
    r = { ...again, problems: again.problems.filter((p) => first.has(key(p))) };
  }
  let done = [];
  if (has('--fix')) try { done = repair(r.problems, state); } catch (e) { r.problems.push({ k: 'repair-failed', u: SITE, d: String(e.stderr || e.message).slice(0, 200) }); }
  if (has('--fix')) try { await reviewQueue(state); } catch (e) { console.log(`review queue: ${e.message}`); }
  const gsc = daily ? await searchConsole(r.sitemap) : null;
  const kinds = [...new Set(r.problems.map((p) => p.k))].sort(), solved = (state.kinds || []).filter((k) => !kinds.includes(k));
  const pending = state.pending || [], fresh = pending.filter((p) => !p.told);
  const text = reportText({ ...r, done, pending: pending.filter((p) => p.type !== 'publish-stories'), gsc, solved });
  // what needs the owner: a new blocking fault or a decision to take (never an article to read)
  const faults = kinds.filter((k) => BLOCKING.includes(k) && !(state.kinds || []).includes(k));
  const asks = fresh.filter((p) => p.type !== 'publish-stories');
  const alert = [...(faults.length ? [`⚠️ ${HOST}: ${faults.map((k) => NAMES[k] || k).join('، ')}. للتفاصيل: /site check`] : []),
    ...asks.map((p) => `🔐 ${HOST}: ${p.why}\nللموافقة: /site approve ${p.id}`)].join('\n');
  console.log(text);
  if (!has('--fix') && !has('--save')) return;
  const news = kinds.some((k) => !(state.kinds || []).includes(k)) || solved.length || done.length || fresh.length;
  if (alert) await tell(alert, 'alert');
  if (news || daily) await tell(text, daily ? 'daily' : 'info');
  for (const p of pending) p.told = true;
  if (daily) state.dailyDay = now().slice(0, 10);
  // the version to come back to: only a visit without any problem makes it
  if (!r.problems.length) { try { state.good = git('rev-parse', 'HEAD'); } catch { /* not a repository */ } }
  // a big fall is remembered against the old list until it is explained, for 3 days at most
  const fell = r.problems.some((p) => p.k === 'sitemap-drop');
  if (fell) state.fellAt ||= now(); else delete state.fellAt;
  if (!fell || Date.now() - new Date(state.fellAt) > 3 * 864e5) state.sitemap = r.sitemap;
  save(STATE, { ...state, at: now(), kinds });
  save(path.join(DIR, 'report.json'), { at: now(), ok: !r.problems.length, stats: r.stats, problems: r.problems.slice(0, 200), done, pending: pending.map(({ id, type, why, at }) => ({ id, type, why, at })), gsc, text });
}
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) await main();
