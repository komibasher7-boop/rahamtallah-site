// node --test scripts/site-monitor.test.mjs — a small fake site with planted faults; nothing leaves this machine.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { execFile, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { jwt, readPage, storyOf } from './site-monitor.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'site-monitor.mjs');
async function world() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mon-')), dir = path.join(root, 'state'), repo = path.join(root, 'repo');
  for (const d of ['data/trend-articles', 'content/articles', 'scripts']) fs.mkdirSync(path.join(repo, d), { recursive: true });
  fs.writeFileSync(path.join(repo, 'config.json'), '{"domain":"x.test"}\n'); fs.writeFileSync(path.join(repo, 'data/moved.json'), '{}\n');
  fs.writeFileSync(path.join(repo, 'scripts/build.mjs'), 'good\n'); fs.copyFileSync(SCRIPT, path.join(repo, 'scripts/site-monitor.mjs'));
  const git = (...a) => execFileSync('git', a, { cwd: repo, encoding: 'utf8' }).trim();
  const save = (m) => { git('add', '-A'); git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', m); return git('rev-parse', 'HEAD'); };
  git('init', '-q', '-b', 'main'); const first = save('first');
  const pages = {}, sent = [];
  const srv = http.createServer((q, s) => {
    if (q.url.startsWith('/bot')) { let b = ''; q.on('data', (c) => (b += c)).on('end', () => { sent.push(JSON.parse(b).text); s.end('{"ok":true}'); }); return; }
    const p = pages[q.url.split('?')[0]]; s.statusCode = p ? 200 : 404; s.setHeader('last-modified', new Date().toUTCString()); s.end(p || 'no');
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const S = `http://127.0.0.1:${srv.address().port}`;
  const html = (p, { robots = 'index,follow', can = S + p, links = [], alt = '' } = {}) => `<html><meta name="robots" content="${robots}"><link rel="canonical" href="${can}">${alt}${links.map((l) => `<a href="${l}">x</a>`).join('')}</html>`;
  const inMap = ['/', '/en/', '/fr/', '/news/', '/trends/', '/about/', '/contact/', '/privacy/', '/terms/', '/editorial/', '/articles/one/', '/trends/two-1/'];
  const setMap = (l) => (pages['/sitemap.xml'] = pages['/news-sitemap.xml'] = `<urlset>${l.map((u) => `<url><loc>${S}${u}</loc></url>`).join('')}</urlset>`);
  for (const p of inMap) pages[p] = html(p);
  for (const p of ['/search/', '/en/search/', '/fr/search/']) pages[p] = html(p, { robots: 'noindex,follow' });
  pages['/robots.txt'] = `User-agent: *\nAllow: /\nSitemap: ${S}/sitemap.xml\n`; setMap(inMap);
  const run = (...a) => new Promise((r) => execFile(process.execPath, [SCRIPT, ...a], { env: { ...process.env, MONITOR_ROOT: repo, MONITOR_DIR: dir, MONITOR_SITE: S, MONITOR_DRY: '1', MONITOR_RECHECK_MS: '0', MONITOR_CONFIG: '/nonexistent', TELEGRAM_API: S, TELEGRAM_BOT_TOKEN: 'T', TELEGRAM_CHAT_ID: '1', GSC_KEY_JSON: '', GSC_KEY_FILE: '' } }, (e, out, err) => r(out + err)));
  const j = (f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')), kinds = () => [...new Set(j('report.json').problems.map((p) => p.k))].sort();
  return { pages, html, setMap, inMap, S, repo, dir, run, j, kinds, git, save, first, sent, moved: () => JSON.parse(fs.readFileSync(path.join(repo, 'data/moved.json'), 'utf8')), end: () => { srv.close(); fs.rmSync(root, { recursive: true, force: true }); } };
}

test('a healthy site: no problem, no repair', async () => {
  const w = await world(); try {
    const out = await w.run('--fix'); assert.match(out, /لا مشاكل/); assert.deepEqual(w.kinds(), []); assert.equal(w.j('state.json').good, w.first); assert.equal(w.git('rev-parse', 'HEAD'), w.first);
  } finally { w.end(); }
});
test('every planted fault is found', async () => {
  const w = await world(); try {
    const { pages: P, html, S } = w;
    P['/about/'] = html('/about/', { robots: 'noindex' }); P['/terms/'] = html('/terms/', { can: `${S}/news/` });
    P['/en/'] = html('/en/', { alt: `<link rel="alternate" hreflang="fr" href="${S}/fr/">` });
    P['/'] = html('/', { links: ['/gone/', '/old/'] }); P['/old/'] = `<html><meta http-equiv="refresh" content="0;url=${S}/news/"></html>`;
    P['/search/'] = html('/search/'); P['/robots.txt'] = 'User-agent: *\nDisallow: /trends/\n'; w.setMap([...w.inMap, '/search/']);
    delete P['/contact/'];
    await w.run('--save');
    assert.deepEqual(w.kinds(), ['404', 'canonical', 'down', 'hreflang', 'link-redirect', 'noindex', 'robots', 'search-in-sitemap', 'search-open']);
  } finally { w.end(); }
});
test('a story that disappeared is redirected, with backup, log and undo', async () => {
  const w = await world(); try {
    await w.run('--fix'); delete w.pages['/trends/two-1/']; w.setMap(w.inMap.filter((x) => x !== '/trends/two-1/'));
    await w.run('--fix'); assert.equal(w.moved()['trends/two-1/'].to, 'trends/');
    const e = fs.readFileSync(path.join(w.dir, 'log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).at(-1);
    assert.equal(e.action, 'redirects'); assert.equal(fs.readFileSync(path.join(w.dir, 'backups', e.backup), 'utf8'), '{}\n');
    assert.ok(w.j('outbox.json').some((m) => m.text.includes('إصلاح تلقائي')));
    assert.deepEqual(w.sent.filter((t) => t.includes('إصلاح تلقائي')), []);   // a self-repair needs nobody
    await w.run('--undo', e.id); assert.deepEqual(w.moved(), {});
  } finally { w.end(); }
});
test('many missing stories wait for the owner', async () => {
  const w = await world(); try {
    w.pages['/news/'] = w.html('/news/', { links: Array.from({ length: 25 }, (_, i) => `/fr/trends/s-${i}/`) });
    await w.run('--fix'); assert.deepEqual(w.moved(), {});
    const p = w.j('report.json').pending[0]; assert.equal(p.type, 'redirects'); assert.match(w.sent.at(-1), new RegExp(`approve ${p.id}`));
    await w.run('--fix'); assert.equal(w.j('report.json').pending.length, 1);
    await w.run('--approve', p.id); assert.equal(Object.keys(w.moved()).length, 25);
    assert.match(await w.run('--approve', p.id), /لا يوجد طلب/);
  } finally { w.end(); }
});
test('a code change that empties the sitemap: rollback is proposed, never done alone', async () => {
  const w = await world(); try {
    const many = Array.from({ length: 80 }, (_, i) => `/articles/a-${i}/`); for (const p of many) w.pages[p] = w.html(p); w.setMap([...w.inMap, ...many]);
    await w.run('--fix'); fs.writeFileSync(path.join(w.repo, 'scripts/build.mjs'), 'bad\n'); fs.writeFileSync(path.join(w.repo, 'content/articles/new.json'), '{}'); w.save('bad change');
    w.setMap(w.inMap); await w.run('--fix');
    const read = () => fs.readFileSync(path.join(w.repo, 'scripts/build.mjs'), 'utf8'), p = w.j('report.json').pending[0];
    assert.equal(p.type, 'rollback'); assert.equal(read(), 'bad\n');
    await w.run('--approve', p.id); assert.equal(read(), 'good\n'); assert.ok(fs.existsSync(path.join(w.repo, 'content/articles/new.json')));
    await w.run('--undo', p.id); assert.equal(read(), 'bad\n');
  } finally { w.end(); }
});
test('the same problem is told once, its end too', async () => {
  const w = await world(); try {
    w.pages['/about/'] = w.html('/about/', { robots: 'noindex' });
    await w.run('--fix'); const n = w.sent.length; await w.run('--fix'); assert.ok(w.sent.length <= n + 1);
    const m = w.sent.length; await w.run('--fix'); assert.equal(w.sent.length, m);
    w.pages['/about/'] = w.html('/about/'); await w.run('--fix'); assert.match(w.j('outbox.json').at(-1).text, /انتهت/); assert.doesNotMatch(w.sent.at(-1), /انتهت/);
  } finally { w.end(); }
});
test('content quality detects thin and duplicate open stories', async () => {
  const w = await world(); try {
    const longText = Array.from({ length: 340 }, (_, i) => `word${i}`).join(' ');
    const shortText = 'too short story content here';
    w.pages['/articles/thin-1/'] = `<html><title>Thin Story</title><link rel="canonical" href="${w.S}/articles/thin-1/"><article><div class="prose"><p>${shortText}</p></div></article></html>`;
    w.pages['/articles/dup-a/'] = `<html><title>Same Headline</title><link rel="canonical" href="${w.S}/articles/dup-a/"><article><div class="prose"><p>${longText}</p></div></article></html>`;
    w.pages['/articles/dup-b/'] = `<html><title>Same Headline</title><link rel="canonical" href="${w.S}/articles/dup-b/"><article><div class="prose"><p>${longText}</p></div></article></html>`;
    w.setMap([...w.inMap, '/articles/thin-1/', '/articles/dup-a/', '/articles/dup-b/']);
    await w.run('--save');
    assert.ok(w.kinds().includes('thin'));
    assert.ok(w.kinds().includes('duplicate'));
  } finally { w.end(); }
});
test('small pieces', () => {
  assert.equal(storyOf('https://a.b/fr/trends/x-1/'), 'trends/x-1/'); assert.equal(storyOf('https://a.b/about/'), '');
  assert.equal(readPage('<meta name="robots" content="noindex,follow">').noindex, true);
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const [h, b, s] = jwt({ client_email: 'a@b', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) }, 'x').split('.');
  assert.ok(crypto.verify('RSA-SHA256', Buffer.from(`${h}.${b}`), publicKey, Buffer.from(s, 'base64url')));
});
