# RAHAMTALLAH — site

Apps + tech news + today's trends. Static site (zero dependencies) built and deployed by GitHub Actions to GitHub Pages.

- `scripts/fetch-news.mjs` — headlines from `config.json` → `newsFeeds` (title, short summary, link to the source).
- `scripts/fetch-trends.mjs` — Google Trends per country, Wikipedia most read, Hacker News, rising GitHub projects.
- `scripts/write-article.mjs` — one original AI article per day (secret `GEMINI_API_KEY`).
- `scripts/similar.mjs`: stories about the same event become one page, the others redirect to it (no file is deleted; `"keep": true` in `data/merged.json` brings one back).
- `scripts/seo-daily.mjs`: `--gate` before each publication, `--daily` every morning (`.github/workflows/seo.yml`), report in `data/seo-report.json`.
- Limits in `config.json` (`researchRunsPerDay`, `trendArticlesPerDay`, `watchRunsPerDay`): `0` = none.
- `scripts/deepen.mjs`: a draft that is too short is completed from its own sources before the quality gate judges it; `scripts/newsroom-log.mjs` writes why a story was refused (`data/newsroom-log.json`) and tells the owner after 8 silent hours.
- The `/live/` section was removed on 2026-12-31 at the owner’s request (copy: tag `backup-before-live-removal-20261231`). The moving headline ticker stays.
- `scripts/build.mjs` — generates `dist/` (AR/EN/FR interface, light/dark/system, RSS, sitemap, search).
- `data/apps.json` — the apps shown on the site; filled by the rb27 bridge on the phone (`site sync-apps`).
- `.github/workflows/site.yml` — every 3 hours + on every push.

Custom domain: set `domain` in `config.json` (writes `CNAME`), then point DNS to GitHub Pages.
Ads: set `adsense.client` (`ca-pub-…`) in `config.json` once AdSense approves the site → automatic ads, `ads.txt` and the privacy section appear by themselves. Optional fixed places: `adsense.slots` `home`, `list`, `article`, `articleEnd`. `ADS_PREVIEW=1 node scripts/build.mjs` shows the places without Google. In AdSense, also switch on the European consent message (Privacy & messaging): the site's own panel steps aside where it is shown.

Consent: first visit, then every 6 months (`CV` in `assets/app.js` asks everyone again when raised). `/#cookies` opens the panel. Google Consent Mode v2 signals.

Photos: `scripts/photos.mjs` shows the real people and players of a story from Wikimedia Commons (free licences, credited). Real people are never drawn by AI. People found in two or more stories get a page under `/topics/`.

Search: set `googleVerification` / `bingVerification` in `config.json`, then submit `sitemap.xml` and `news-sitemap.xml`.

Design: crystal glass (`assets/style.css`, one recipe for every pane, solid fallback without backdrop-filter); the home page is built in `buildLang()` of `scripts/build.mjs` (front, big stories, trends, sections, latest). The logo (`LOGO`) takes the colours of the theme. Backup of the previous design: tag `backup-before-glass-redesign-20270101`.
