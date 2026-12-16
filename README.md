# RAHAMTALLAH — site

Apps + tech news + today's trends. Static site (zero dependencies) built and deployed by GitHub Actions to GitHub Pages.

- `scripts/fetch-news.mjs` — headlines from `config.json` → `newsFeeds` (title, short summary, link to the source).
- `scripts/fetch-trends.mjs` — Google Trends per country, Wikipedia most read, Hacker News, rising GitHub projects.
- `scripts/write-article.mjs` — one original AI article per day (secret `GEMINI_API_KEY`), labelled as AI-assisted.
- `scripts/build.mjs` — generates `dist/` (AR/EN/FR interface, light/dark/system, RSS, sitemap, search).
- `data/apps.json` — the apps shown on the site; filled by the rb27 bridge on the phone (`site sync-apps`).
- `.github/workflows/site.yml` — every 3 hours + on every push.

Custom domain: set `domain` in `config.json` (writes `CNAME`), then point DNS to GitHub Pages.
Ads: set `adsense.client` (`ca-pub-…`) and slot ids once AdSense approves the site — `ads.txt` and the privacy section are generated automatically.
