#!/usr/bin/env node
/**
 * Classifies pages on rahamtallah.com, backs up weak/duplicate pages to the PRIVATE
 * komibasher7-boop/MyApps repository (verifying privacy + backup integrity first),
 * deletes them cleanly with 301 (to strong topical match) or 410/Gone, cleans sitemaps,
 * internal links and ticker, and optionally notifies the owner on Telegram.
 *
 * Usage:
 *   node scripts/prune-weak.mjs --classify          # print classification summary only
 *   node scripts/prune-weak.mjs --dry-run           # simulate full plan without writing
 *   node scripts/prune-weak.mjs --apply [--notify] [--push]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  ROOT, DATA, config, readJson, writeJson, listArticles, isWithdrawn,
  isNoiseTrendTerm, isSearchTrend, publishersOf, normText, textTokens,
  tokenJaccard, canonicalUrlKey, today,
} from './lib.mjs';
import { issuesOf, adsensePolicyIssues, evaluateQualityGate, readGate, sameText, GATE } from './quality.mjs';
import { entries, twins } from './similar.mjs';

const HOME = os.homedir();
const MYAPPS_REPO = 'komibasher7-boop/MyApps';
const EXPECTED_OWNER = 'komibasher7-boop';
const MYAPPS_ROOT = path.resolve(process.env.MYAPPS_ROOT || path.join(HOME, 'MyApps'));
const CORE_LANGS = ['ar', 'en', 'fr'];

export const PROTECTED_ROOT_PAGES = new Set([
  '', 'index.html', 'about/', 'contact/', 'editorial/', 'privacy/', 'terms/',
  'news/', 'trends/', 'sudan/', 'sports/', 'apps/', 'live/', 'search/', 'archive/', '404.html',
]);

function readTrendArticles(taDir = path.join(DATA, 'trend-articles')) {
  if (!fs.existsSync(taDir)) return [];
  return fs.readdirSync(taDir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => ({ file: f, ...readJson(path.join(taDir, f), {}) }))
    .filter((a) => a?.slug);
}

function followTarget(startId, twMap, movedMap, validSet, seen = new Set()) {
  if (!startId || seen.has(startId)) return '';
  if (validSet.has(startId)) return startId;
  seen.add(startId);
  if (twMap.has(startId)) return followTarget(twMap.get(startId), twMap, movedMap, validSet, seen);
  if (movedMap[startId]?.to) return followTarget(movedMap[startId].to, twMap, movedMap, validSet, seen);
  return '';
}

function findBestStrongMatch(item, kind, strongMeta, translationsDir) {
  const isArt = kind === 'article';
  const en = isArt ? readJson(path.join(translationsDir, item.slug, 'en.json'), {}) : {};
  const arTitle = isArt ? item.title : (item.title?.ar || '');
  const enTitle = isArt ? (en.title || '') : (item.title?.en || '');
  const topic = isArt ? (item.topic || '') : (item.term || '');
  const srcTitles = (item.sources || []).map((s) => s.title || '').join(' ');
  const tokAll = textTokens(`${arTitle} ${enTitle} ${topic} ${srcTitles}`);
  const tokAr = textTokens(`${arTitle} ${srcTitles}`);
  const urls = new Set((item.sources || []).map((s) => canonicalUrlKey(s.url)).filter(Boolean));
  const at = +new Date(item.published || item.date || 0) || 0;

  const tokTitleOnly = textTokens(`${arTitle} ${enTitle}`);
  let best = null;
  for (const m of strongMeta) {
    if (at && m.at && Math.abs(m.at - at) > 21 * 864e5) continue;
    let shared = 0;
    for (const u of urls) if (m.urls.has(u)) shared++;
    const simAll = tokenJaccard(tokAll, m.tokAll);
    const simAr = tokenJaccard(tokAr, m.tokAr);
    const simTitle = tokenJaccard(tokTitleOnly, m.tokTitle);
    const simSrc = Math.max(0, ...(m.srcToks || []).map((st) => tokenJaccard(tokTitleOnly, st)));
    const score = Math.max(simAll, simAr, simTitle, simSrc) + shared * 0.22;
    const isMatch = shared >= 2
      || simAll >= 0.35
      || simAr >= 0.30
      || simTitle >= 0.25
      || simSrc >= 0.42
      || (shared >= 1 && Math.max(simAll, simAr, simTitle) >= 0.22);
    if (isMatch && (!best || score > best.score)) {
      best = { id: m.id, score };
    }
  }
  return best?.id || '';
}

/**
 * Classifies all content items into keep (strong, original, indexed) vs delete (weak, duplicate, noindex).
 */
export function classifySite({ root = ROOT, gateFile = GATE } = {}) {
  const dataDir = path.join(root, 'data');
  const trDir = path.join(root, 'content', 'translations');
  const taDir = path.join(dataDir, 'trend-articles');
  const cfg = readJson(path.join(root, 'config.json'), {});
  const baseUrl = (cfg.domain ? `https://${cfg.domain}` : cfg.baseUrl || 'https://rahamtallah.com').replace(/\/$/, '');
  const gate = readGate(gateFile);
  const moved = readJson(path.join(dataDir, 'moved.json'), {});
  const arts = fs.existsSync(path.join(root, 'content', 'articles'))
    ? fs.readdirSync(path.join(root, 'content', 'articles'))
        .filter((f) => f.endsWith('.json'))
        .map((f) => ({ ...readJson(path.join(root, 'content', 'articles', f), {}), file: f }))
        .filter((a) => a.slug)
    : [];
  const trends = readTrendArticles(taDir);

  const validEntries = entries(
    arts.filter((a) => a.title && a.body),
    trends.filter((t) => t.body?.ar && t.title?.ar),
  );
  const twMap = twins(validEntries);

  // Detect same-text duplicates across ALL articles and trends
  const textList = [
    ...arts.filter((a) => a.body).map((a) => ({ id: `articles/${a.slug}/`, text: String(a.body) })),
    ...trends.filter((t) => t.body?.ar).map((t) => ({ id: `trends/${t.slug}/`, text: String(t.body.ar) })),
  ];
  const dupMap = new Map();
  for (const [a, b, ratio] of sameText(textList, 0.28)) {
    const eA = validEntries.find((e) => e.id === a);
    const eB = validEntries.find((e) => e.id === b);
    const aBetter = (eA?.main || 0) !== (eB?.main || 0)
      ? (eA?.main || 0) > (eB?.main || 0)
      : (eA?.words || 0) >= (eB?.words || 0);
    const [loser, winner] = aBetter ? [b, a] : [a, b];
    if (!dupMap.has(loser)) dupMap.set(loser, { target: winner, ratio });
  }

  // First pass: evaluate articles
  const artEvaluations = new Map();
  for (const a of arts) {
    const id = `articles/${a.slug}/`;
    const reasons = [];
    if (!a.title || !a.body) reasons.push('missing-content');
    else {
      if (isWithdrawn(a)) reasons.push('old-sources');
      if (twMap.has(id)) reasons.push(`duplicate:${twMap.get(id)}`);
      if (dupMap.has(id)) reasons.push(`same-text:${dupMap.get(id).target}`);
      for (const iss of issuesOf(a, { translationsDir: trDir })) {
        if (!reasons.includes(iss)) reasons.push(iss);
      }
      for (const pol of adsensePolicyIssues(a)) {
        if (!reasons.includes(pol)) reasons.push(pol);
      }
      if (gate.gate === 'approved' && !gate.approved?.[id]) {
        reasons.push('noindex-unapproved');
      }
    }
    artEvaluations.set(id, { item: a, reasons: [...new Set(reasons)] });
  }

  const strongArtIds = new Set(
    [...artEvaluations.entries()].filter(([, v]) => v.reasons.length === 0).map(([id]) => id),
  );

  // Build metadata for strong articles to also catch cross-type duplicates in trends
  const strongArtMeta = arts
    .filter((a) => strongArtIds.has(`articles/${a.slug}/`))
    .map((a) => {
      const en = readJson(path.join(trDir, a.slug, 'en.json'), {});
      const srcTitles = (a.sources || []).map((s) => s.title || '').join(' ');
      return {
        id: `articles/${a.slug}/`,
        at: +new Date(a.published || a.date || 0) || 0,
        tokAll: textTokens(`${a.title} ${en.title || ''} ${a.topic || ''} ${srcTitles}`),
        tokAr: textTokens(`${a.title} ${srcTitles}`),
        tokTitle: textTokens(`${a.title} ${en.title || ''}`),
        srcToks: (a.sources || []).map((s) => textTokens(s.title || '')).filter((s) => s.size >= 3),
        urls: new Set((a.sources || []).map((s) => canonicalUrlKey(s.url)).filter(Boolean)),
      };
    });

  // Second pass: evaluate trend articles (strictly keep only strong, non-duplicate, indexed searchTrends)
  const trendEvaluations = new Map();
  for (const t of trends) {
    const id = `trends/${t.slug}/`;
    const reasons = [];
    if (!t.title?.ar || !t.body?.ar) reasons.push('missing-content');
    else {
      if (isWithdrawn(t)) reasons.push('old-sources');
      if (isNoiseTrendTerm(t.term)) reasons.push('noise-trend');
      if (twMap.has(id)) reasons.push(`duplicate:${twMap.get(id)}`);
      if (dupMap.has(id)) reasons.push(`same-text:${dupMap.get(id).target}`);
      for (const iss of issuesOf(t, { translationsDir: trDir })) {
        if (!reasons.includes(iss)) reasons.push(iss);
      }
      for (const pol of adsensePolicyIssues(t)) {
        if (!reasons.includes(pol)) reasons.push(pol);
      }
      if (cfg.trendsInSearch === 'best' && !isSearchTrend(t)) {
        reasons.push('noindex-below-search-threshold');
      }
      if (gate.gate === 'approved' && !gate.approved?.[id]) {
        reasons.push('noindex-unapproved');
      }
      // Cross-duplicate against surviving strong articles
      const crossArt = findBestStrongMatch(t, 'trend', strongArtMeta, trDir);
      if (crossArt) {
        reasons.push(`duplicate-article:${crossArt}`);
      }
    }
    trendEvaluations.set(id, { item: t, reasons: [...new Set(reasons)] });
  }

  const strongTrendIds = new Set(
    [...trendEvaluations.entries()].filter(([, v]) => v.reasons.length === 0).map(([id]) => id),
  );
  const strongIds = new Set([...strongArtIds, ...strongTrendIds]);

  const strongMeta = [
    ...strongArtMeta,
    ...trends
      .filter((t) => strongTrendIds.has(`trends/${t.slug}/`))
      .map((t) => {
        const srcTitles = (t.sources || []).map((s) => s.title || '').join(' ');
        return {
          id: `trends/${t.slug}/`,
          at: +new Date(t.date || 0) || 0,
          tokAll: textTokens(`${t.title?.ar || ''} ${t.title?.en || ''} ${t.term || ''} ${srcTitles}`),
          tokAr: textTokens(`${t.title?.ar || ''} ${srcTitles}`),
          tokTitle: textTokens(`${t.title?.ar || ''} ${t.title?.en || ''}`),
          srcToks: (t.sources || []).map((s) => textTokens(s.title || '')).filter((s) => s.size >= 3),
          urls: new Set((t.sources || []).map((s) => canonicalUrlKey(s.url)).filter(Boolean)),
        };
      }),
  ];

  // Determine 301 vs 410 for every item to delete
  const toDelete = [];
  const pfx = (l) => (l === 'ar' ? '' : `${l}/`);

  for (const [id, { item, reasons }] of artEvaluations) {
    if (reasons.length === 0) continue;
    let target = followTarget(id, twMap, moved, strongIds);
    if (!target && dupMap.has(id)) target = followTarget(dupMap.get(id).target, twMap, moved, strongIds);
    if (!target) target = findBestStrongMatch(item, 'article', strongMeta, trDir);

    const trSlugDir = path.join(trDir, item.slug);
    const extraLangs = fs.existsSync(trSlugDir)
      ? fs.readdirSync(trSlugDir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5))
      : [];
    const langs = [...new Set([...CORE_LANGS, ...extraLangs])];
    toDelete.push({
      id,
      slug: item.slug,
      kind: 'article',
      title: item.title || item.slug,
      reasons,
      langs,
      urls: langs.map((l) => `${baseUrl}/${pfx(l)}${id}`),
      action: target ? '301' : '410',
      redirectTo: target ? `${baseUrl}/${target}` : '',
      redirectTargetId: target || '',
    });
  }

  for (const [id, { item, reasons }] of trendEvaluations) {
    if (reasons.length === 0) continue;
    let target = followTarget(id, twMap, moved, strongIds);
    if (!target && dupMap.has(id)) target = followTarget(dupMap.get(id).target, twMap, moved, strongIds);
    if (!target) {
      const dupArtReason = reasons.find((r) => r.startsWith('duplicate-article:'));
      if (dupArtReason) target = dupArtReason.slice('duplicate-article:'.length);
    }
    if (!target) target = findBestStrongMatch(item, 'trend', strongMeta, trDir);

    const bodyLangs = Object.keys(item.body || {}).filter((k) => typeof item.body[k] === 'string' && item.body[k].trim());
    const langs = [...new Set([...CORE_LANGS, ...bodyLangs])];
    toDelete.push({
      id,
      slug: item.slug,
      kind: 'trend',
      title: item.title?.ar || item.title?.en || item.term || item.slug,
      term: item.term || '',
      reasons,
      langs,
      urls: langs.map((l) => `${baseUrl}/${pfx(l)}${id}`),
      action: target ? '301' : '410',
      redirectTo: target ? `${baseUrl}/${target}` : '',
      redirectTargetId: target || '',
    });
  }

  // Also audit existing moved.json entries pointing to deleted/section targets
  const staleMoved = [];
  for (const [from, m] of Object.entries(moved)) {
    if (strongIds.has(from) || toDelete.some((d) => d.id === from)) continue;
    const resolved = followTarget(m?.to || '', twMap, moved, strongIds);
    if (resolved) {
      staleMoved.push({ from, action: '301', to: resolved, langs: m?.langs || CORE_LANGS });
    } else {
      staleMoved.push({ from, action: '410', oldTo: m?.to || '', langs: m?.langs || CORE_LANGS });
    }
  }

  return {
    baseUrl,
    kept: {
      articles: strongArtIds.size,
      trends: strongTrendIds.size,
      total: strongIds.size,
      ids: [...strongIds].sort(),
    },
    deleted: toDelete,
    staleMoved,
    summary: {
      articlesKept: strongArtIds.size,
      trendsKept: strongTrendIds.size,
      totalKept: strongIds.size,
      articlesDeleted: toDelete.filter((d) => d.kind === 'article').length,
      trendsDeleted: toDelete.filter((d) => d.kind === 'trend').length,
      totalDeleted: toDelete.length,
      redirect301: toDelete.filter((d) => d.action === '301').length,
      gone410: toDelete.filter((d) => d.action === '410').length,
      staleMovedFixed301: staleMoved.filter((s) => s.action === '301').length,
      staleMovedTo410: staleMoved.filter((s) => s.action === '410').length,
    },
  };
}

// ---------- MyApps privacy + backup + verification ----------
function ghApi(endpoint, jq = '') {
  if (endpoint === `repos/${MYAPPS_REPO}` && process.env.MYAPPS_REPO_JSON) return JSON.parse(process.env.MYAPPS_REPO_JSON);
  if (endpoint === `repos/${MYAPPS_REPO}/collaborators` && process.env.MYAPPS_COLLABS_JSON) return JSON.parse(process.env.MYAPPS_COLLABS_JSON);
  if (endpoint === `repos/${MYAPPS_REPO}/keys` && process.env.MYAPPS_KEYS_JSON) return JSON.parse(process.env.MYAPPS_KEYS_JSON);
  const args = ['api', endpoint, ...(jq ? ['--jq', jq] : [])];
  return JSON.parse(execFileSync('gh', args, { encoding: 'utf8', timeout: 25000, maxBuffer: 20 * 1024 * 1024 }));
}

export async function verifyMyAppsPrivate() {
  const repo = ghApi(`repos/${MYAPPS_REPO}`);
  if (repo.private !== true || String(repo.visibility).toLowerCase() !== 'private') {
    throw new Error(`ABORT: ${MYAPPS_REPO} is NOT private (visibility=${repo.visibility})`);
  }
  const collabs = ghApi(`repos/${MYAPPS_REPO}/collaborators`);
  const unexpected = (Array.isArray(collabs) ? collabs : []).map((c) => c.login).filter((l) => l !== EXPECTED_OWNER);
  if (unexpected.length) {
    throw new Error(`ABORT: unexpected collaborators in ${MYAPPS_REPO}: ${unexpected.join(', ')}`);
  }
  const keys = ghApi(`repos/${MYAPPS_REPO}/keys`);
  if (Array.isArray(keys) && keys.length > 0) {
    throw new Error(`ABORT: unexpected deploy keys in ${MYAPPS_REPO} (${keys.length})`);
  }
  return { private: true, visibility: repo.visibility, owner: EXPECTED_OWNER };
}

function copyIfExists(src, dst) {
  if (!fs.existsSync(src)) return false;
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
  return true;
}

function copyDirIfExists(src, dst) {
  if (!fs.existsSync(src)) return 0;
  let count = 0;
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const sp = path.join(src, e.name);
    const dp = path.join(dst, e.name);
    if (e.isDirectory()) count += copyDirIfExists(sp, dp);
    else { fs.copyFileSync(sp, dp); count++; }
  }
  return count;
}

const RESTORE_SCRIPT = `#!/usr/bin/env node
// Restores any deleted page(s) back into ~/rahamtallah-site from this archive batch.
// Usage:
//   node restore.mjs --list
//   node restore.mjs --slug <slug>
//   node restore.mjs --all
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const siteIdx = args.indexOf('--site');
const SITE = path.resolve(siteIdx >= 0 ? args[siteIdx + 1] : path.join(os.homedir(), 'rahamtallah-site'));
const manifest = JSON.parse(fs.readFileSync(path.join(HERE, 'manifest.json'), 'utf8'));

if (args.includes('--list') || (!args.includes('--all') && !args.includes('--slug'))) {
  console.log(\`Archive batch: \${manifest.createdAt} (\${manifest.items.length} items)\`);
  for (const it of manifest.items.slice(0, 40)) {
    console.log(\`  \${it.kind.padEnd(7)} \${it.slug} [\${it.action}] -> \${it.reasons.join(',')}\`);
  }
  if (manifest.items.length > 40) console.log(\`  ... and \${manifest.items.length - 40} more in manifest.json\`);
  process.exit(0);
}

const slugFilter = args.includes('--slug') ? args[args.indexOf('--slug') + 1] : '';
const targets = args.includes('--all') ? manifest.items : manifest.items.filter((x) => x.slug === slugFilter || x.id === slugFilter);
if (!targets.length) { console.error('No matching item found in manifest.json'); process.exit(1); }

const copyDir = (src, dst) => {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (e.isDirectory()) copyDir(s, d); else fs.copyFileSync(s, d);
  }
};

const removedPath = path.join(SITE, 'data', 'removed.json');
const removed = fs.existsSync(removedPath) ? JSON.parse(fs.readFileSync(removedPath, 'utf8')) : {};
const movedPath = path.join(SITE, 'data', 'moved.json');
const moved = fs.existsSync(movedPath) ? JSON.parse(fs.readFileSync(movedPath, 'utf8')) : {};
const qualityPath = path.join(SITE, 'data', 'quality.json');
const quality = fs.existsSync(qualityPath) ? JSON.parse(fs.readFileSync(qualityPath, 'utf8')) : {};

let restored = 0;
for (const it of targets) {
  if (it.kind === 'article') {
    const src = path.join(HERE, 'data', 'articles', \`\${it.slug}.json\`);
    const dst = path.join(SITE, 'content', 'articles', \`\${it.slug}.json\`);
    if (fs.existsSync(src)) { fs.mkdirSync(path.dirname(dst), { recursive: true }); fs.copyFileSync(src, dst); restored++; }
    copyDir(path.join(HERE, 'data', 'translations', it.slug), path.join(SITE, 'content', 'translations', it.slug));
  } else {
    const src = path.join(HERE, 'data', 'trend-articles', \`\${it.slug}.json\`);
    const dst = path.join(SITE, 'data', 'trend-articles', \`\${it.slug}.json\`);
    if (fs.existsSync(src)) { fs.mkdirSync(path.dirname(dst), { recursive: true }); fs.copyFileSync(src, dst); restored++; }
  }
  delete removed[it.id];
  delete moved[it.id];
  if (quality.held) delete quality.held[it.id];
}
fs.writeFileSync(removedPath, JSON.stringify(removed, null, 2) + '\\n');
fs.writeFileSync(movedPath, JSON.stringify(moved, null, 2) + '\\n');
fs.writeFileSync(qualityPath, JSON.stringify(quality, null, 2) + '\\n');
console.log(\`Restored \${restored} item(s) to \${SITE}. Run "node scripts/build.mjs" to rebuild.\`);
`;

export async function backupWeakToMyApps(plan, { root = ROOT, myappsRoot = MYAPPS_ROOT, noPush = false } = {}) {
  // 1. Strict privacy verification before touching anything
  const privacy = await verifyMyAppsPrivate();

  if (!fs.existsSync(path.join(myappsRoot, '.git'))) {
    throw new Error(`MyApps git repository not found at ${myappsRoot}`);
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const batchRel = path.join('_backup', 'rahamtallah-site-archive', stamp);
  const batchDir = path.join(myappsRoot, batchRel);
  fs.mkdirSync(batchDir, { recursive: true });

  // Snapshot config & state files before deletion
  const snapDir = path.join(batchDir, 'snapshots');
  for (const rel of ['config.json', 'data/quality.json', 'data/quality-report.json', 'data/moved.json', 'data/merged.json', 'data/trends-explained.json', 'data/removed.json']) {
    copyIfExists(path.join(root, rel), path.join(snapDir, rel));
  }

  let filesCopied = 0;
  let htmlCopied = 0;
  const distDir = path.join(root, 'dist');
  const pfx = (l) => (l === 'ar' ? '' : `${l}/`);

  for (const it of plan.deleted) {
    it.backupFiles = [];
    if (it.kind === 'article') {
      const srcArt = path.join(root, 'content', 'articles', `${it.slug}.json`);
      const dstRel = path.join('data', 'articles', `${it.slug}.json`);
      if (copyIfExists(srcArt, path.join(batchDir, dstRel))) { filesCopied++; it.backupFiles.push(dstRel); }
      const srcTr = path.join(root, 'content', 'translations', it.slug);
      const trRel = path.join('data', 'translations', it.slug);
      const nTr = copyDirIfExists(srcTr, path.join(batchDir, trRel));
      if (nTr) { filesCopied += nTr; it.backupFiles.push(trRel); }
    } else {
      const srcTa = path.join(root, 'data', 'trend-articles', `${it.slug}.json`);
      const dstRel = path.join('data', 'trend-articles', `${it.slug}.json`);
      if (copyIfExists(srcTa, path.join(batchDir, dstRel))) { filesCopied++; it.backupFiles.push(dstRel); }
    }
    // Backup rendered HTML pages across all languages when present in dist/
    for (const l of it.langs) {
      const relHtml = path.join(pfx(l) + it.id, 'index.html');
      const srcHtml = path.join(distDir, relHtml);
      const dstHtmlRel = path.join('html', relHtml);
      if (copyIfExists(srcHtml, path.join(batchDir, dstHtmlRel))) htmlCopied++;
    }
  }

  const manifest = {
    createdAt: new Date().toISOString(),
    site: plan.baseUrl,
    repo: 'komibasher7-boop/rahamtallah-site',
    backupRepo: MYAPPS_REPO,
    batchPath: batchRel.replace(/\\/g, '/'),
    summary: plan.summary,
    items: plan.deleted,
    staleMoved: plan.staleMoved,
  };
  writeJson(path.join(batchDir, 'manifest.json'), manifest);

  const csvRows = [
    'kind,slug,action,redirect_to,reasons,urls',
    ...plan.deleted.map((it) => [
      it.kind,
      it.slug,
      it.action,
      it.redirectTo,
      it.reasons.join('; '),
      it.urls.join(' | '),
    ].map((c) => `"${String(c || '').replace(/"/g, '""')}"`).join(',')),
  ];
  fs.writeFileSync(path.join(batchDir, 'urls-and-reasons.csv'), csvRows.join('\n') + '\n');
  fs.writeFileSync(path.join(batchDir, 'restore.mjs'), RESTORE_SCRIPT, { mode: 0o755 });
  fs.writeFileSync(path.join(batchDir, 'README.md'), [
    `# Archive — rahamtallah.com Weak Pages (${stamp})`,
    ``,
    `- **Site**: ${plan.baseUrl}`,
    `- **Articles deleted**: ${plan.summary.articlesDeleted} (kept: ${plan.summary.articlesKept})`,
    `- **Trends deleted**: ${plan.summary.trendsDeleted} (kept: ${plan.summary.trendsKept})`,
    `- **301 redirects to matching strong pages**: ${plan.summary.redirect301}`,
    `- **410 / Gone**: ${plan.summary.gone410}`,
    ``,
    `## How to restore`,
    `\`\`\`bash`,
    `node restore.mjs --list`,
    `node restore.mjs --slug <slug>`,
    `node restore.mjs --all`,
    `\`\`\``,
  ].join('\n') + '\n');

  // Safe git add ONLY the new batch folder (never --force, never stage deletions or unrelated dirs)
  const batchGitPath = batchRel.replace(/\\/g, '/');
  execFileSync('git', ['add', '--', batchGitPath], { cwd: myappsRoot, stdio: 'pipe' });
  const deletedStaged = execFileSync('git', ['diff', '--cached', '--diff-filter=D', '--name-only'], { cwd: myappsRoot, encoding: 'utf8' }).trim();
  if (deletedStaged) {
    execFileSync('git', ['reset', 'HEAD', '--', batchGitPath], { cwd: myappsRoot, stdio: 'pipe' });
    throw new Error(`ABORT: unexpected staged deletions detected in MyApps`);
  }
  const staged = execFileSync('git', ['diff', '--cached', '--name-only'], { cwd: myappsRoot, encoding: 'utf8' }).trim().split('\n').filter(Boolean);
  if (!staged.length) {
    throw new Error('ABORT: nothing staged in MyApps backup');
  }

  execFileSync('git', ['commit', '-m', `Archive rahamtallah-site weak pages (${plan.summary.totalDeleted}) [skip ci]`], { cwd: myappsRoot, stdio: 'pipe' });
  const commitSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: myappsRoot, encoding: 'utf8' }).trim();

  if (!noPush) {
    await verifyMyAppsPrivate();
    execFileSync('git', ['fetch', 'origin', 'main'], { cwd: myappsRoot, stdio: 'pipe' });
    const behind = Number(execFileSync('git', ['rev-list', '--count', 'HEAD..origin/main'], { cwd: myappsRoot, encoding: 'utf8' }).trim());
    if (behind > 0) {
      const rb = spawnSync('git', ['rebase', '--autostash', 'origin/main'], { cwd: myappsRoot, encoding: 'utf8' });
      if (rb.status !== 0) {
        spawnSync('git', ['rebase', '--abort'], { cwd: myappsRoot });
        throw new Error(`ABORT: git rebase origin/main failed (never force-pushing): ${rb.stderr}`);
      }
    }
    execFileSync('git', ['push', 'origin', 'main'], { cwd: myappsRoot, stdio: 'pipe' });
    await verifyMyAppsPrivate();

    // Verify backup is actually readable on GitHub private repo
    const remoteCheck = ghApi(`repos/${MYAPPS_REPO}/contents/${batchGitPath}/manifest.json`, '{sha: .sha, size: .size, name: .name}');
    if (!remoteCheck?.sha || remoteCheck.size <= 0) {
      throw new Error('ABORT: backup verification on GitHub failed (manifest.json missing)');
    }
  }

  return {
    ok: true,
    privacy,
    batchPath: batchGitPath,
    commitSha,
    filesCopied,
    htmlCopied,
    stagedFiles: staged.length,
    verifiedRemote: !noPush,
  };
}

export function applyPrunePlan(plan, { root = ROOT } = {}) {
  const dataDir = path.join(root, 'data');
  const trDir = path.join(root, 'content', 'translations');
  const artDir = path.join(root, 'content', 'articles');
  const taDir = path.join(dataDir, 'trend-articles');
  const gatePath = path.join(dataDir, 'quality.json');
  const movedPath = path.join(dataDir, 'moved.json');
  const removedPath = path.join(dataDir, 'removed.json');
  const tePath = path.join(dataDir, 'trends-explained.json');

  const gate = readJson(gatePath, {});
  gate.approved ||= {};
  gate.held ||= {};
  const moved = readJson(movedPath, {});
  const removed = readJson(removedPath, {});
  const keptSet = new Set(plan.kept.ids);
  const nowDate = today();

  let filesDeleted = 0;
  for (const it of plan.deleted) {
    if (it.kind === 'article') {
      const f = path.join(artDir, `${it.slug}.json`);
      if (fs.existsSync(f)) { fs.rmSync(f, { force: true }); filesDeleted++; }
      const td = path.join(trDir, it.slug);
      if (fs.existsSync(td)) fs.rmSync(td, { recursive: true, force: true });
    } else {
      const f = path.join(taDir, `${it.slug}.json`);
      if (fs.existsSync(f)) { fs.rmSync(f, { force: true }); filesDeleted++; }
    }
    delete gate.approved[it.id];
    delete gate.held[it.id];

    if (it.action === '301' && it.redirectTargetId && keptSet.has(it.redirectTargetId)) {
      moved[it.id] = { to: it.redirectTargetId, langs: it.langs, at: nowDate, reason: it.reasons[0] || 'duplicate' };
      delete removed[it.id];
    } else {
      delete moved[it.id];
      removed[it.id] = { at: nowDate, kind: it.kind, langs: it.langs, reasons: it.reasons };
    }
  }

  // Clean orphaned translation folders
  if (fs.existsSync(trDir)) {
    for (const d of fs.readdirSync(trDir)) {
      if (!fs.existsSync(path.join(artDir, `${d}.json`))) {
        fs.rmSync(path.join(trDir, d), { recursive: true, force: true });
      }
    }
  }

  // Clean stale entries in moved.json so no redirect points to deleted pages or section roots
  for (const s of plan.staleMoved) {
    if (s.action === '301' && keptSet.has(s.to)) {
      moved[s.from] = { to: s.to, langs: s.langs, at: nowDate };
    } else {
      delete moved[s.from];
      removed[s.from] = { at: nowDate, kind: s.from.split('/')[0] || 'page', langs: s.langs, reasons: ['stale-section-redirect'] };
    }
  }

  // Also ensure any existing moved.json entry points to a surviving strong page
  for (const [from, m] of Object.entries(moved)) {
    if (!keptSet.has(m?.to || '')) {
      delete moved[from];
      removed[from] = { at: nowDate, kind: from.split('/')[0] || 'page', langs: m?.langs || CORE_LANGS, reasons: ['target-removed'] };
    }
  }

  // Clean data/trends-explained.json of noise/deleted references
  if (fs.existsSync(tePath)) {
    const te = readJson(tePath, { items: [] });
    if (Array.isArray(te.items)) {
      te.items = te.items.filter((x) => !isNoiseTrendTerm(x.term));
      writeJson(tePath, te);
    }
  }

  writeJson(gatePath, gate);
  writeJson(movedPath, moved);
  writeJson(removedPath, removed);

  return {
    filesDeleted,
    movedCount: Object.keys(moved).length,
    removedCount: Object.keys(removed).length,
  };
}

async function sendTelegram(text) {
  let token = process.env.TELEGRAM_BOT_TOKEN || process.env.MONITOR_TELEGRAM_TOKEN || '';
  let chatId = process.env.TELEGRAM_CHAT_ID || process.env.MONITOR_TELEGRAM_CHAT || '';
  if (!token || !chatId) {
    const cfg = readJson(path.join(HOME, '.config', 'telegram-bot', 'config.json'), {});
    token ||= cfg.token || '';
    chatId ||= cfg.ownerId || '';
  }
  if (!token || !chatId) return false;
  try {
    const r = await fetch(`${process.env.TGBOT_API_BASE || 'https://api.telegram.org'}/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
      signal: AbortSignal.timeout(15000),
    });
    return r.ok;
  } catch { return false; }
}

export async function runAutoPrune({ root = ROOT, notify = false, dryRun = false, pushSite = false, myappsRoot = MYAPPS_ROOT } = {}) {
  const plan = classifySite({ root });
  if (!plan.deleted.length && !plan.staleMoved.length) {
    return { ok: true, changed: false, summary: plan.summary };
  }
  if (dryRun) {
    return { ok: true, dryRun: true, summary: plan.summary };
  }
  const backupRes = await backupWeakToMyApps(plan, { root, myappsRoot });
  const applyRes = applyPrunePlan(plan, { root });

  // Rebuild dist and run quality & SEO gate
  execFileSync(process.execPath, [path.join(root, 'scripts', 'build.mjs')], { cwd: root, stdio: 'inherit' });
  execFileSync(process.execPath, [path.join(root, 'scripts', 'seo-daily.mjs'), '--gate'], { cwd: root, stdio: 'inherit' });
  execFileSync(process.execPath, [path.join(root, 'scripts', 'quality.mjs')], { cwd: root, stdio: 'inherit' });

  if (pushSite) {
    execFileSync('git', ['add', '-A', '--', 'content', 'data'], { cwd: root, stdio: 'pipe' });
    let hasChanges = false;
    try { execFileSync('git', ['diff', '--cached', '--quiet'], { cwd: root, stdio: 'pipe' }); } catch { hasChanges = true; }
    if (hasChanges) {
      execFileSync('git', ['commit', '-m', `Site: prune ${plan.summary.totalDeleted} weak/noindex pages (backed up to MyApps)`], { cwd: root, stdio: 'pipe' });
      execFileSync('git', ['pull', '-q', '--rebase', '-X', 'ours', 'origin', 'main'], { cwd: root, stdio: 'pipe' });
      execFileSync('git', ['push', 'origin', 'main'], { cwd: root, stdio: 'pipe' });
    }
  }

  if (notify && plan.summary.totalDeleted > 0) {
    const msg = [
      `🧹 تنظيف تلقائي للصفحات الضعيفة في rahamtallah.com`,
      `• المحذوفة: ${plan.summary.totalDeleted} (مقالات: ${plan.summary.articlesDeleted} | ترند: ${plan.summary.trendsDeleted})`,
      `• تحويل 301 لصفحة مطابقة: ${plan.summary.redirect301} | إزالة 410: ${plan.summary.gone410}`,
      `• الباقية القوية: ${plan.summary.totalKept}`,
      `• النسخة الاحتياطية (${MYAPPS_REPO} خاص): ${backupRes.batchPath}`,
    ].join('\n');
    await sendTelegram(msg);
  }

  return { ok: true, changed: true, summary: plan.summary, backup: backupRes, applied: applyRes };
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2);
  if (args.includes('--classify') || args.includes('--dry-run')) {
    const plan = classifySite();
    console.log(JSON.stringify({
      summary: plan.summary,
      sample301: plan.deleted.filter((d) => d.action === '301').map((d) => `${d.id} -> ${d.redirectTargetId} (${d.reasons[0]})`),
      sample410: plan.deleted.filter((d) => d.action === '410').slice(0, 10).map((d) => `${d.id} (${d.reasons.join(',')})`),
    }, null, 2));
  } else if (args.includes('--apply')) {
    runAutoPrune({
      notify: args.includes('--notify'),
      pushSite: args.includes('--push'),
    }).then((res) => {
      console.log(JSON.stringify(res, null, 2));
    }).catch((err) => {
      console.error(`prune-weak failed: ${err.message}`);
      process.exit(1);
    });
  } else {
    console.log('Usage: node scripts/prune-weak.mjs [--classify | --dry-run | --apply [--notify] [--push]]');
  }
}
