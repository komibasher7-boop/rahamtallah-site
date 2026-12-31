import { isSiteArt, isOldUpload, sameShot, photoIssues } from './news-photo.mjs';
import { isCentral } from './photos.mjs';
import crypto from 'node:crypto';
// node --test scripts/quality.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {
  evaluateQualityGate,
  autoPublishGate,
  setAutoPublish,
  holdArticle,
  sourceCopyCheck, publishIssues, freshnessIssues } from './quality.mjs';
import { today, ROOT } from './lib.mjs';
import { execFileSync } from 'node:child_process';

function makeArabicBody(wordsCount = 520, seed = 'الحوسبة السحابية') {
  const sections = ['## الخلفية والتفاصيل', '## مواقف المصادر والبيانات', '## التأثير على القراء', '## ما القادم'];
  const attrs = ['بحسب رويترز', 'وفقاً لتقرير ذي فيرج', 'أشارت بلومبرغ إلى أن', 'ذكرت وكالة أسوشيتد برس'];
  const out = [];
  let total = 0;
  let idx = 0;
  while (total < wordsCount) {
    if (idx % 12 === 0 && sections.length) {
      const h = sections.shift();
      out.push('\n' + h + '\n');
      total += h.split(/\s+/).length;
    }
    const attr = attrs[idx % attrs.length];
    const line = `${attr} التطورات المتعلقة بملف ${seed} تشمل خطوات عملية ومراجعات فنية دقيقة ومستقلة رقم ${idx + 1}.`;
    out.push(line);
    total += line.split(/\s+/).length;
    idx++;
  }
  return out.join(' ');
}

function makeTranslations(trDir, slug, wordsCount = 420) {
  fs.mkdirSync(path.join(trDir, slug), { recursive: true });
  const enWords = [];
  const frWords = [];
  let i = 0;
  while (enWords.length < wordsCount) {
    enWords.push(...`Analysis point ${++i} regarding technology governance and verified source updates.`.split(/\s+/));
  }
  i = 0;
  while (frWords.length < wordsCount) {
    frWords.push(...`Analyse détaillée numéro ${++i} sur les développements technologiques et sources vérifiées.`.split(/\s+/));
  }
  fs.writeFileSync(path.join(trDir, slug, 'en.json'), JSON.stringify({
    lang: 'en', title: 'Verified global tech policy analysis report', summary: 'Detailed summary covering three independent publishers and key outcomes.', body: enWords.join(' '),
  }));
  fs.writeFileSync(path.join(trDir, slug, 'fr.json'), JSON.stringify({
    lang: 'fr', title: 'Analyse vérifiée des politiques technologiques mondiales', summary: 'Résumé détaillé reposant sur trois éditeurs indépendants et points clés.', body: frWords.join(' '),
  }));
}

let shot = 0;
const picture = () => {
  const n = ++shot;
  return { file: `assets/photos/test-${n}.webp`, wide: `assets/photos/test-${n}-w.webp`, title: `source:test-${n}`, source_image_url: `https://example.org/${n}.jpg`, verified_by: 'vision+source', dhash: hash16(n), name: { ar: 'صورة' } };
};
const hash16 = (n) => crypto.createHash('sha256').update(`shot-${n}`).digest('hex').slice(0, 16);
function makeArticle(slug, overrides = {}) {
  const d = today();
  const photo = picture();
  return {
    slug,
    date: d,
    published: `${d}T10:00:00Z`,
    title: 'تحليل شامل لتطورات الحوسبة السحابية ومعايير الأمان الجديدة',
    description: 'تقرير تحليلي يوثق أحدث التغييرات التقنية بالاعتماد على ثلاث مصادر مستقلة موثوقة.',
    summary: 'تقرير تحليلي يوثق أحدث التغييرات التقنية بالاعتماد على ثلاث مصادر مستقلة موثوقة.',
    key_points: ['نقطة أولى موثقة من المصادر', 'نقطة ثانية حول التأثير العملي', 'نقطة ثالثة لما هو قادم'],
    body: makeArabicBody(520, slug),
    sources: [
      { title: 'Source One', publisher: 'Reuters', url: 'https://reuters.com/tech/1', date: d },
      { title: 'Source Two', publisher: 'The Verge', url: 'https://theverge.com/tech/2', date: d },
      { title: 'Source Three', publisher: 'Bloomberg', url: 'https://bloomberg.com/tech/3', date: d },
    ],
    photos: [photo],
    image: photo.wide,
    ...overrides,
  };
}

test('mandatory quality gate approves a strong original article, logs it and sends nothing to the chat', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qg-'));
  const trDir = path.join(root, 'tr');
  const gateFile = path.join(root, 'quality.json');
  const logFile = path.join(root, 'auto-publish-log.json');
  fs.writeFileSync(gateFile, JSON.stringify({ gate: 'approved', autoPublish: { enabled: true, maxPerDay: 5 }, approved: {}, held: {} }));

  const sent = [];
  const srv = http.createServer((req, res) => {
    let b = '';
    req.on('data', (c) => (b += c)).on('end', () => { sent.push(JSON.parse(b)); res.end('{"ok":true}'); });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const prevEnv = { ...process.env };
  process.env.TGBOT_API_BASE = `http://127.0.0.1:${srv.address().port}`;
  process.env.TELEGRAM_BOT_TOKEN = 'test-token';
  process.env.TELEGRAM_CHAT_ID = '999';
  delete process.env.NO_TELEGRAM_SEND;

  try {
    const slug = `${today()}-strong-cloud-report`;
    makeTranslations(trDir, slug);
    const art = makeArticle(slug, { body: makeArabicBody(520, 'الحوسبة السحابية') });
    const rawSources = [
      'Completely different source phrasing about enterprise data centers and compliance audits worldwide.',
      'Independent editorial discussing energy efficiency and server hardware roadmaps.',
    ];
    const res = await autoPublishGate(art, {
      sourceTexts: rawSources,
      existing: [],
      gateFile,
      logFile,
      translationsDir: trDir,
      siteUrl: 'https://rahamtallah.com',
    });
    assert.equal(res.status, 'published');
    assert.equal(res.evaluation.passed, true);
    assert.equal(res.evaluation.score, 100);
    const g = JSON.parse(fs.readFileSync(gateFile, 'utf8'));
    assert.equal(g.approved[`articles/${slug}/`].by, 'auto-gate');
    assert.equal(sent.length, 0);
    assert.equal(JSON.parse(fs.readFileSync(logFile, 'utf8')).at(-1).text, undefined);
  } finally {
    process.env = prevEnv;
    srv.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('quality gate blocks copied source text, duplicates, AdSense violations, and daily cap', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'qg2-'));
  const trDir = path.join(root, 'tr');
  const gateFile = path.join(root, 'quality.json');
  const logFile = path.join(root, 'auto-publish-log.json');
  fs.writeFileSync(gateFile, JSON.stringify({ gate: 'approved', autoPublish: { enabled: true, maxPerDay: 5 }, approved: {}, held: {} }));
  const prevNoTg = process.env.NO_TELEGRAM_SEND;
  process.env.NO_TELEGRAM_SEND = '1';

  try {
    // 1. Source copy detection
    const slugCopy = `${today()}-copied-story`;
    makeTranslations(trDir, slugCopy);
    const artCopy = makeArticle(slugCopy, { body: makeArabicBody(520, 'الذكاء الاصطناعي') });
    const copyCheck = sourceCopyCheck(artCopy.body, [artCopy.body]);
    assert.equal(copyCheck.copied, true);
    const resCopy = await autoPublishGate(artCopy, { sourceTexts: [artCopy.body], existing: [], gateFile, logFile, translationsDir: trDir });
    assert.equal(resCopy.status, 'held');
    assert.ok(resCopy.evaluation.issues.some((i) => i.startsWith('source-copy')));

    // 2. AdSense policy violation (hard block: improvable = false)
    const slugAd = `${today()}-casino-promo`;
    makeTranslations(trDir, slugAd);
    const artAd = makeArticle(slugAd, { title: 'أفضل موقع كازينو أونلاين وربح مضمون 100% الآن' });
    const evalAd = evaluateQualityGate(artAd, { existing: [], translationsDir: trDir });
    assert.equal(evalAd.passed, false);
    assert.equal(evalAd.improvable, false);
    assert.ok(evalAd.issues.includes('adsense-policy'));

    // 3. Duplicate against existing article
    const slugDup = `${today()}-dup-story`;
    makeTranslations(trDir, slugDup);
    const artDup = makeArticle(slugDup, { body: makeArabicBody(520, 'الذكاء الاصطناعي') });
    const evalDup = evaluateQualityGate(artDup, { existing: [artCopy], translationsDir: trDir });
    assert.equal(evalDup.passed, false);
    assert.ok(evalDup.issues.some((i) => i.startsWith('duplicate:') || i.startsWith('same-text:')));

    // 4. Daily cap = 5
    const g = JSON.parse(fs.readFileSync(gateFile, 'utf8'));
    for (let i = 1; i <= 5; i++) g.approved[`articles/cap-${i}/`] = { at: today(), by: 'auto-gate' };
    fs.writeFileSync(gateFile, JSON.stringify(g));
    const slugCap = `${today()}-sixth-story`;
    makeTranslations(trDir, slugCap);
    const resCap = await autoPublishGate(makeArticle(slugCap, { body: makeArabicBody(520, 'الأمن السيبراني') }), { existing: [], gateFile, logFile, translationsDir: trDir });
    assert.equal(resCap.status, 'draft');
    assert.match(resCap.reason, /^daily-cap:/);

    // 5. Pause & hold controls
    setAutoPublish(false, gateFile);
    assert.equal(JSON.parse(fs.readFileSync(gateFile, 'utf8')).autoPublish.enabled, false);
    const holdRes = holdArticle(slugCap, 'owner-undo', gateFile);
    assert.equal(holdRes.held, true);
    assert.equal(JSON.parse(fs.readFileSync(gateFile, 'utf8')).held[`articles/${slugCap}/`], 'owner-undo');

    // 6. the log keeps a trace only: nothing to deliver to the chat
    const gateFile2 = path.join(root, 'quality2.json');
    const logFile2 = path.join(root, 'auto-publish-log2.json');
    fs.writeFileSync(gateFile2, JSON.stringify({ gate: 'approved', autoPublish: { enabled: true, maxPerDay: 5 }, approved: {}, held: {} }));
    const slugDef = `${today()}-silent-publication`;
    makeTranslations(trDir, slugDef);
    const resDef = await autoPublishGate(makeArticle(slugDef, { body: makeArabicBody(520, 'الحوسبة الكمية') }), { existing: [], gateFile: gateFile2, logFile: logFile2, translationsDir: trDir });
    assert.equal(resDef.status, 'published');
    assert.equal(JSON.parse(fs.readFileSync(logFile2, 'utf8'))[0].text, undefined);

    // 7. Unlimited daily publishing when maxPerDay === 0 (quality gate remains strict)
    const gateFileUnl = path.join(root, 'quality-unl.json');
    const logFileUnl = path.join(root, 'auto-publish-log-unl.json');
    const approvedMany = {};
    for (let i = 1; i <= 12; i++) approvedMany[`articles/prev-${i}/`] = { at: today(), by: 'auto-gate' };
    fs.writeFileSync(gateFileUnl, JSON.stringify({ gate: 'approved', autoPublish: { enabled: true, maxPerDay: 0 }, approved: approvedMany, held: {} }));
    const slugUnl = `${today()}-thirteenth-strong-story`;
    makeTranslations(trDir, slugUnl);
    const resUnl = await autoPublishGate(makeArticle(slugUnl, { body: makeArabicBody(520, 'الطاقة المتجددة') }), {
      existing: [], gateFile: gateFileUnl, logFile: logFileUnl, translationsDir: trDir,
    });
    assert.equal(resUnl.status, 'published');
  } finally {
    if (prevNoTg === undefined) delete process.env.NO_TELEGRAM_SEND;
    else process.env.NO_TELEGRAM_SEND = prevNoTg;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a story is not published with an unverified or already used picture, or with old news', () => {
  const art = makeArticle('pictures');
  assert.deepEqual(publishIssues(art, { stories: [] }), []);
  assert.deepEqual(photoIssues({ ...art, photos: [], image: '' }, []), ['no-verified-photo']);
  assert.deepEqual(photoIssues({ ...art, photos: [{ ...art.photos[0], verified_by: undefined }] }, []), ['no-verified-photo']);
  assert.deepEqual(photoIssues(art, [{ slug: 'other', photos: art.photos }]), ['duplicate-photo:other']);
  const old = new Date(Date.now() - 12 * 864e5).toISOString().slice(0, 10);
  assert.deepEqual(freshnessIssues({ sources: art.sources.map((s) => ({ ...s, date: old })) }), ['stale-news']);
  assert.deepEqual(freshnessIssues({ sources: art.sources.map(({ date, ...s }) => s) }), ['stale-news']);
  // Mixed fresh + old (>5 days) sources must also be rejected as stale news
  assert.deepEqual(freshnessIssues({ sources: [art.sources[0], art.sources[1], { ...art.sources[2], date: old }] }), ['stale-news']);
});

test('logos, old uploads and re-cuts of one shot are refused', () => {
  assert.ok(isSiteArt('/wp-content/uploads/site-logo.png'));
  assert.ok(isSiteArt('/img/default-share.jpg'));
  assert.ok(!isSiteArt('/wp-content/uploads/2026/12/portrait-of-a-cameraman.jpg'));
  assert.ok(isOldUpload('https://x.org/wp-content/uploads/2026/10/office.jpg', '2026-12-31'));
  assert.ok(!isOldUpload('https://x.org/wp-content/uploads/2026/12/a.jpg', '2026-12-31'));
  assert.ok(sameShot('00ff00ff00ff00ff', '00ff00ff00ff00fe'));
  assert.ok(!sameShot('00ff00ff00ff00ff', 'ff00ff00ff00ff00'));
  assert.ok(!isCentral({ title: 'Cameraman killed in Gedaref strike', summary: 'A drone hit a hotel.' }, { en: 'Ed Miliband' }));
  assert.ok(isCentral({ title: 'Miliband announces sanctions' }, { en: 'Ed Miliband' }));
});

test('a picture chosen first but refused at the second look is never used', async () => {
  const { sourcePhoto } = await import('./news-photo.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pic-')), rel = path.relative(ROOT, path.join(dir, 'a.webp'));
  const ppm = path.join(dir, 'a.ppm');
  fs.writeFileSync(ppm, Buffer.concat([Buffer.from('P6\n800 450\n255\n'), Buffer.from(Array.from({ length: 800 * 450 * 3 }, (_, i) => (i * 7 + (i >> 9)) % 256))]));
  execFileSync('cwebp', ['-quiet', ppm, '-o', path.join(dir, 'a.webp')]);
  const current = [{ file: rel, wide: rel, title: 'source:second-look', source_photo: true, publisher: 'X' }], say = () => {};
  const base = { stories: [], current, say, allowExtraSources: false, look: async () => ({ pick: 1 }) };
  const story = { slug: '', title: 'Chip talks', date: today(), sources: [] };
  assert.equal(await sourcePhoto(story, { ...base, confirm: async () => ({ ok: false, reason: 'generic: chips' }) }), null);
  const kept = await sourcePhoto(story, { ...base, confirm: async () => ({ ok: true, kind: 'event' }) });
  assert.equal(kept.kind, 'event'); assert.ok(kept.confirmed);
  fs.rmSync(dir, { recursive: true, force: true });
});
