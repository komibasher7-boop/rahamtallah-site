// node --test scripts/prune-weak.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { classifySite, applyPrunePlan, backupWeakToMyApps, verifyMyAppsPrivate } from './prune-weak.mjs';
import { discardWeakDraft } from './quality.mjs';

test('verifyMyAppsPrivate refuses non-private repo or unexpected collaborators', async () => {
  const prev = { ...process.env };
  try {
    process.env.MYAPPS_REPO_JSON = JSON.stringify({ private: false, visibility: 'public' });
    process.env.MYAPPS_COLLABS_JSON = JSON.stringify([{ login: 'komibasher7-boop' }]);
    process.env.MYAPPS_KEYS_JSON = JSON.stringify([]);
    await assert.rejects(() => verifyMyAppsPrivate(), /NOT private/i);

    process.env.MYAPPS_REPO_JSON = JSON.stringify({ private: true, visibility: 'private' });
    process.env.MYAPPS_COLLABS_JSON = JSON.stringify([{ login: 'komibasher7-boop' }, { login: 'stranger' }]);
    await assert.rejects(() => verifyMyAppsPrivate(), /collaborators/i);

    process.env.MYAPPS_COLLABS_JSON = JSON.stringify([{ login: 'komibasher7-boop' }]);
    process.env.MYAPPS_KEYS_JSON = JSON.stringify([{ id: 1 }]);
    await assert.rejects(() => verifyMyAppsPrivate(), /deploy keys/i);

    process.env.MYAPPS_KEYS_JSON = JSON.stringify([]);
    const ok = await verifyMyAppsPrivate();
    assert.equal(ok.private, true);
  } finally {
    process.env = prev;
  }
});

test('classifySite, backupWeakToMyApps (noPush) and applyPrunePlan handle weak pages cleanly and restore works', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'prune-test-'));
  const site = path.join(tmp, 'site');
  const myapps = path.join(tmp, 'myapps');
  for (const d of ['content/articles', 'content/translations/strong-1', 'content/translations/weak-1', 'data/trend-articles', 'dist/trends/weak-trend-1']) {
    fs.mkdirSync(path.join(site, d), { recursive: true });
  }
  fs.mkdirSync(myapps, { recursive: true });
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: myapps });
  execFileSync('git', ['config', 'user.name', 't'], { cwd: myapps });
  execFileSync('git', ['config', 'user.email', 't@t'], { cwd: myapps });
  fs.writeFileSync(path.join(myapps, 'README.md'), 'init\n');
  execFileSync('git', ['add', '.'], { cwd: myapps });
  execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: myapps });

  const todayStr = new Date().toISOString().slice(0, 10);
  const strongBody = Array.from({ length: 120 }, (_, i) => `${i % 30 === 0 ? '\n## عنوان فرعي\n' : ''}بحسب رويترز ووفقاً لتقرير بلومبرغ أشارت المصادر إلى تفاصيل رقم ${i}.`).join(' ');
  const enBody = Array.from({ length: 360 }, (_, i) => `Verified technology policy report item ${i}.`).join(' ');
  const frBody = Array.from({ length: 360 }, (_, i) => `Rapport vérifié sur la politique technologique ${i}.`).join(' ');

  fs.writeFileSync(path.join(site, 'config.json'), JSON.stringify({ domain: 'example.test', trendsInSearch: 'best' }));
  fs.writeFileSync(path.join(site, 'data/moved.json'), JSON.stringify({ 'trends/old-section-redirect/': { to: 'trends/', langs: ['ar', 'en', 'fr'] } }));
  fs.writeFileSync(path.join(site, 'data/quality.json'), JSON.stringify({
    gate: 'approved',
    autoPublish: { enabled: true, maxPerDay: 5 },
    approved: { 'articles/strong-1/': { at: todayStr, by: 'auto-gate' } },
    held: { 'articles/weak-1/': 'short' },
  }));

  fs.writeFileSync(path.join(site, 'content/articles/strong-1.json'), JSON.stringify({
    slug: 'strong-1', date: todayStr, published: `${todayStr}T10:00:00Z`,
    title: 'تقرير تقني قوي وأصلي حول الحوسبة السحابية والأمان',
    description: 'ملخص تحليلي مفصل وموثق من ثلاث مصادر مستقلة موثوقة.',
    key_points: ['أ', 'ب', 'ج'],
    body: strongBody,
    sources: [
      { title: 'S1', publisher: 'Reuters', url: 'https://reuters.com/1', date: todayStr },
      { title: 'S2', publisher: 'Bloomberg', url: 'https://bloomberg.com/2', date: todayStr },
      { title: 'S3', publisher: 'AP', url: 'https://apnews.com/3', date: todayStr },
    ],
  }));
  fs.writeFileSync(path.join(site, 'content/translations/strong-1/en.json'), JSON.stringify({ title: 'Strong cloud security report', summary: 'Summary', body: enBody }));
  fs.writeFileSync(path.join(site, 'content/translations/strong-1/fr.json'), JSON.stringify({ title: 'Rapport cloud solide', summary: 'Résumé', body: frBody }));

  fs.writeFileSync(path.join(site, 'content/articles/weak-1.json'), JSON.stringify({
    slug: 'weak-1', date: todayStr, title: 'مقال قصير وضعيف', description: 'قصير', body: 'نص قصير جداً بلا مصادر كافية.', sources: [],
  }));
  fs.writeFileSync(path.join(site, 'data/trend-articles/weak-trend-1.json'), JSON.stringify({
    slug: 'weak-trend-1', term: 'test trend', date: `${todayStr}T08:00:00Z`,
    title: { ar: 'ترند ضعيف', en: 'Weak trend', fr: 'Tendance faible' },
    body: { ar: 'نص قصير', en: 'Short', fr: 'Court' },
    sources: [],
  }));
  fs.writeFileSync(path.join(site, 'dist/trends/weak-trend-1/index.html'), '<html><body>weak</body></html>');

  const prev = { ...process.env };
  process.env.MYAPPS_REPO_JSON = JSON.stringify({ private: true, visibility: 'private' });
  process.env.MYAPPS_COLLABS_JSON = JSON.stringify([{ login: 'komibasher7-boop' }]);
  process.env.MYAPPS_KEYS_JSON = JSON.stringify([]);
  try {
    const plan = classifySite({ root: site, gateFile: path.join(site, 'data/quality.json') });
    assert.equal(plan.summary.articlesKept, 1);
    assert.equal(plan.summary.articlesDeleted, 1);
    assert.equal(plan.summary.trendsDeleted, 1);

    const bRes = await backupWeakToMyApps(plan, { root: site, myappsRoot: myapps, noPush: true });
    assert.equal(bRes.ok, true);
    assert.ok(fs.existsSync(path.join(myapps, bRes.batchPath, 'manifest.json')));
    assert.ok(fs.existsSync(path.join(myapps, bRes.batchPath, 'restore.mjs')));

    const aRes = applyPrunePlan(plan, { root: site });
    assert.equal(aRes.filesDeleted, 2);
    assert.equal(fs.existsSync(path.join(site, 'content/articles/strong-1.json')), true);
    assert.equal(fs.existsSync(path.join(site, 'content/articles/weak-1.json')), false);
    assert.equal(fs.existsSync(path.join(site, 'data/trend-articles/weak-trend-1.json')), false);
    const removed = JSON.parse(fs.readFileSync(path.join(site, 'data/removed.json'), 'utf8'));
    assert.ok(removed['trends/weak-trend-1/']);

    // Test restore.mjs recovers weak-1 back to site
    execFileSync(process.execPath, [path.join(myapps, bRes.batchPath, 'restore.mjs'), '--slug', 'weak-1', '--site', site]);
    assert.equal(fs.existsSync(path.join(site, 'content/articles/weak-1.json')), true);

    // Test discardWeakDraft removes weak draft cleanly
    discardWeakDraft('weak-1', { root: site, translationsDir: path.join(site, 'content/translations'), gateFile: path.join(site, 'data/quality.json') });
    assert.equal(fs.existsSync(path.join(site, 'content/articles/weak-1.json')), false);
  } finally {
    process.env = prev;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
