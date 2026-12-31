// Writes one original AI article (Gemini + Google Search grounding) from today's news and trends.
// Usage: node scripts/write-article.mjs [--topic "..."] [--force]
// Needs GEMINI_API_KEY. Without --force it skips when an article already exists for today
// or when the daily limit (config.articlesPerDay) is reached.
import path from 'node:path';
import { attachArchive, needsPhoto } from './archive.mjs';
import { cleanSubjects, attachPhotos } from './photos.mjs';
import { ROOT, DATA, config, readJson, writeJson, listArticles, articlePrompt, extractJson, saveArticle, today, limitOf, READY_WORDS, publishersOf, translateNow, livePublish, clip, stripHtml } from './lib.mjs';
import { textIssues, evaluateQualityGate, autoPublishGate, discardWeakDraft } from './quality.mjs';

const args = process.argv.slice(2);
const topic = args.includes('--topic') ? args[args.indexOf('--topic') + 1] || '' : '';
const force = args.includes('--force');
const cfg = config();
const key = process.env.GEMINI_API_KEY || String(process.env.GEMINI_API_KEYS || '').split(',')[0].trim() || (process.env.RB27_URL ? 'rb27' : '');
if (!key) { console.log('GEMINI_API_KEY missing — skipping article.'); process.exit(0); }

const articles = listArticles();
const doneToday = articles.filter((a) => a.date === today() && a.engine?.startsWith('gemini')).length;
if (!force && doneToday >= limitOf(cfg.articlesPerDay, 1)) { console.log(`Daily article limit reached (${doneToday}).`); process.exit(0); }

const prompt = articlePrompt({
  news: readJson(path.join(DATA, 'news.json'), { items: [] }).items,
  trends: readJson(path.join(DATA, 'trends.json'), {}),
  topic,
  recent: articles,
});

const models = cfg.geminiModels || ['gemini-2.5-flash', 'gemini-flash-latest', 'gemini-2.5-flash-lite'];
let lastErr;
for (const model of models) {
  for (const grounded of [true, false]) {
    try {
      const body = { contents: [{ role: 'user', parts: [{ text: prompt }] }] };
      if (grounded) body.tools = [{ google_search: {} }];
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(180000),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(`${model}: HTTP ${r.status} ${j.error?.message || ''}`.slice(0, 200));
      const text = (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
      const parsed = extractJson(text);
      // Grounding redirect links expire, so only the model's own source list (real article URLs) is kept.
      parsed.sources = (parsed.sources || []).filter((s) => !/vertexaisearch|grounding-api-redirect/.test(String(s.url)));
      const bodyMd = String(parsed.body_markdown || parsed.body || '').trim();
      const words = bodyMd.split(/\s+/).filter(Boolean).length;
      if (words < READY_WORDS) throw new Error(`article too short (${words} words, needs ${READY_WORDS})`);
      if ((bodyMd.match(/^#{2,3}\s/gm) || []).length < 3) throw new Error('article lacks structure (needs 3 headings)');
      if (publishersOf(parsed) < (cfg.minSources || 3)) throw new Error(`needs at least ${cfg.minSources || 3} independent sources`);
      const defects = textIssues(`${parsed.title || ''}\n${parsed.description || ''}\n${bodyMd}`, 'ar');
      if (defects.length) throw new Error(`text quality issue (${defects.join(', ')})`);
      const a = saveArticle(parsed, { engine: `gemini:${model}`, topic });
      const file = path.join(ROOT, 'content', 'articles', `${a.slug}.json`);
      const full = readJson(file, {});
      let real = false;
      try { real = await attachPhotos(file, cleanSubjects(parsed.photo_subjects)); } catch (e) { console.log(`  · photos: ${e.message}`); }
      Object.assign(full, readJson(file, {}), {
        kind: 'story',
        summary: clip(stripHtml(parsed.summary || parsed.description || ''), 420),
        key_points: (parsed.key_points || []).map((p) => clip(stripHtml(p), 220)).filter(Boolean).slice(0, 5),
        verified: (parsed.sources || []).length,
      });
      writeJson(file, full);
      if (!real || needsPhoto(readJson(file, {}))) { try { await attachArchive(file); } catch (e) { console.log(`  · archive: ${e.message}`); } }
      translateNow(full.slug);
      let gate = evaluateQualityGate(readJson(file, {}));
      if (!gate.passed && gate.improvable) {
        console.log(`  ↻ improving article (${gate.issues.join(', ')})`);
        gate = evaluateQualityGate(readJson(file, {}));
      }
      if (!gate.passed) {
        discardWeakDraft(full.slug);
        throw new Error(`rejected by permanent quality gate (${gate.issues.join(', ')})`);
      }
      const pubRes = await autoPublishGate(readJson(file, {}));
      if (pubRes.reason === 'quality-failed') {
        discardWeakDraft(full.slug);
        throw new Error(`rejected by auto-publish quality gate (${pubRes.evaluation.issues.join(', ')})`);
      }
      console.log(`  · quality gate: ${pubRes.status} (${pubRes.evaluation.score}/100)`);
      if (pubRes.status === 'published') livePublish(`Newsroom: ${clip(full.title, 50)}`);
      console.log(`✓ article: ${a.slug} — ${a.title}`);
      process.exit(0);
    } catch (e) {
      lastErr = e;
      console.log(`✗ ${model}${grounded ? ' (search)' : ''}: ${e.message}`);
    }
  }
}
console.log(`No article today: ${lastErr?.message}`);
// Never fail the whole site build because of the article.
process.exit(0);
