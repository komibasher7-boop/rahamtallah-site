// Writes one original AI article (Gemini + Google Search grounding) from today's news and trends.
// Usage: node scripts/write-article.mjs [--topic "..."] [--force]
// Needs GEMINI_API_KEY. Without --force it skips when an article already exists for today
// or when the daily limit (config.articlesPerDay) is reached.
import path from 'node:path';
import { DATA, config, readJson, listArticles, articlePrompt, extractJson, saveArticle, today } from './lib.mjs';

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
      const a = saveArticle(parsed, { engine: `gemini:${model}`, topic });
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
