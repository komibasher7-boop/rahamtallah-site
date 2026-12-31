import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { deepen, unsupportedFigures, repetition } from './deepen.mjs';
import { recordRound, reasonAr } from './newsroom-log.mjs';
import { modelsFor } from './lib.mjs';

const text = (n, p = 'كلمة') => Array.from({ length: n }, (_, i) => `${p}${'ابتثجحخد'[i % 8]}${'رزسشصضط'[Math.floor(i / 8) % 7]}${'عغفقكلمن'[Math.floor(i / 56) % 8]}${'هوي'[Math.floor(i / 448) % 3]}`).join(' ');
const sections = (n) => ({ enough: true, sections: Array.from({ length: 5 }, (_, i) => ({ heading: `عنوان ${i + 1}`, paragraphs: [text(n, `قسم${'أبجده'[i]}`)] })) });
const src = [{ publisher: 'A', title: 'T', text: 'It cost $15.7 billion for 1,500 people on 29 December; 57% agreed.' }];

test('a long and clean draft is left alone, without any AI call', async () => {
  const r = await deepen({ title: 't', body: text(500) }, src, () => assert.fail('no call expected'));
  assert.equal(r.reason, ''); assert.equal(r.rounds, 0);
});
test('a short draft is completed, then accepted', async () => {
  const r = await deepen({ title: 't', body: text(390) }, src, async () => sections(130));
  assert.equal(r.reason, ''); assert.ok(r.body.split(/\s+/).length >= 650); assert.equal((r.body.match(/^## /gm) || []).length, 5);
});
test('the limit is not lowered: still short after two rounds is refused', async () => {
  let n = 0; const r = await deepen({ title: 't', body: text(300) }, src, async () => { n++; return sections(70); });
  assert.equal(n, 2); assert.match(r.reason, /too short \(\d+ words, needs 450\)/);
});
test('thin sources: refused instead of padded', async () => {
  const r = await deepen({ title: 't', body: text(300) }, src, async () => ({ enough: false }));
  assert.match(r.reason, /too few facts/);
});
test('an invented figure is refused, a sourced one passes in any digits', async () => {
  assert.deepEqual(unsupportedFigures('كلفت ١٥٫٧ مليار دولار لنحو 1500 شخص، ووافق 57% في 29 ديسمبر', src.map((s) => s.text)), []);
  assert.deepEqual(unsupportedFigures('قُتل 48 شخصاً', src.map((s) => s.text)), ['48']);
  const r = await deepen({ title: 't', body: `${text(500)} 48` }, src, async () => { throw new Error('HTTP 429'); });
  assert.match(r.reason, /no source \(48\)/);
});
test('padding is seen', () => { assert.ok(repetition(`${text(60)} ${text(60)}`) > 0.4); assert.ok(repetition(text(200)) < 0.04); });
test('writing starts with the strong models, light work with the light ones', () => {
  const cfg = { geminiModels: ['a-flash', 'b-lite', 'c-flash', 'gemma-x'] };
  assert.deepEqual(modelsFor('write', cfg), ['a-flash', 'c-flash', 'b-lite', 'gemma-x']); assert.deepEqual(modelsFor('light', cfg), ['b-lite', 'a-flash', 'c-flash', 'gemma-x']);
});
test('silence is reported once, with reasons, and not while stories go online', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'nl-')), file = path.join(d, 'r.json'), logFile = path.join(d, 'l.json'), now = Date.parse('2026-12-31T10:00:00Z'), sent = [];
  const o = { file, logFile, send: async (t) => { sent.push(t); return false; }, now, articles: [{ published: '2026-12-30T19:54:38Z' }] };
  const quality = [{ topic: 'Oracle deal', status: 'refused', reason: 'article too short (383 words, needs 450)' }];
  assert.equal((await recordRound(quality, { ...o, file: path.join(d, 'q.json') })).told, false);   // a refused story is not a fault
  const t = [{ topic: 'Oracle deal', status: 'refused', reason: 'gemini: HTTP 429 quota' }];
  assert.equal((await recordRound(t, o)).told, true); assert.match(sent[0], /14 ساعة/); assert.doesNotMatch(sent[0], /Oracle/);
  assert.equal((await recordRound(t, { ...o, now: now + 3 * 3600e3 })).told, false);
  assert.equal(JSON.parse(fs.readFileSync(logFile)).length, 1); assert.equal(JSON.parse(fs.readFileSync(file)).runs.length, 2);
  assert.equal((await recordRound(t, { ...o, file: path.join(d, 'x.json'), articles: [{ published: '2026-12-31T06:00:00Z' }] })).told, false);
  assert.match(reasonAr('missing:en'), /الترجمة/); fs.rmSync(d, { recursive: true });
});
