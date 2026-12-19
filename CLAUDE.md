# CLAUDE.md

Guidance for Claude Code working in this repository.

## What this is

The **Everpure Research Newsletter Builder** turns a 30-day research cycle (tracked in
Notion, with linked Google Slides decks) into a leadership-ready monthly **Research
Roundup**, published to GitHub Pages and distributed by email. It is a hybrid
**Python (ingestion/normalization) + Node.js (evidence + rendering)** static-site generator.

**Core principle:** deterministic build outputs are the evidence substrate; editorial
synthesis must never invent certainty beyond what the evidence supports.

> Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the pipeline and component map,
> [docs/OPERATIONS.md](docs/OPERATIONS.md) for the monthly runbook and editorial rules, and
> [docs/CHANGE_HISTORY.md](docs/CHANGE_HISTORY.md) for why the code looks the way it does.
> The canonical project context lives in [docs/handoff/](docs/handoff/).

## Commands

```bash
# Dev tooling setup (once)
make install-dev              # pip deps + ruff/pyright/pytest + npm + pre-commit

# The gates (same as CI) — run before declaring work done
make check                    # ruff + pyright + pytest + eslint + prettier + tsc + node tests
make fmt                      # auto-format & auto-fix (ruff + prettier + eslint)

# Individual checks
ruff check . && ruff format --check .   # Python lint + format
pyright                                 # Python typecheck (lenient/basic)
pytest                                  # Python smoke tests
npm run lint                            # ESLint (JS)
npm run typecheck                       # tsc --checkJs (lenient)
npm test                                # Node smoke tests

# Build
./run_all.sh                  # LOCAL build: parse data/Everpure.html -> output/
bash netlify/build.sh         # FULL build (live fetch + evidence pipeline) -> publish/
```

CI runs `.github/workflows/ci.yml` (lint + typecheck + tests) on every push/PR. Pages
deploy runs separately in `.github/workflows/deploy-pages.yml` — **do not fold CI into it.**

## How the build works (short version)

Two entry points: `run_all.sh` (local, always uses the committed `data/Everpure.html`
snapshot → `output/`) and `netlify/build.sh` (CI, layered live-fetch fallback → `publish/`).

`data/Everpure.html` is **auto-maintained**: after a live CI build, the Pages workflow runs
`scripts/refresh_committed_snapshot.py` and commits the freshly-fetched HTML back to `main`
(`[skip ci]`, only when changed). Don't hand-edit it expecting the edit to persist — a live
build overwrites it. Fallback builds leave it untouched. See OPERATIONS.md "Committed snapshot
auto-refresh".

The pipeline has a **strict order** (see ARCHITECTURE.md). Two invariants that have broken
before:

- External research ingest runs **after** deck fetch/PDF ingest and **before**
  `build_evidence_packs.js`.
- Static newsletter generation runs **after** evidence packs / clean evidence / concept
  evidence — it depends on that substrate.

An issue normally covers the 30 days up to the latest research week; one issue can widen that
via `netlify/content/issue_window.json` (applies from `since` until the next month's research arrives; data stays bounded by its dates — see
OPERATIONS.md "Custom issue window"). Issue numbers count frozen issues, so a skipped month doesn't
skip a number.

There are two output layers: **stage-1** (deterministic JSON: evidence packs, concept
evidence) and **stage-2** (the hand-authored writers `render_stage2_*_current.js` that
rewrite the static `newsletter/*` artifacts). Stage-2 writers are tightly scoped — the
default writer touches only `newsletter/default.*` + `api/newsletter-default.*`; the
marketing writer only its own artifact. The default brief's **per-issue editorial copy lives
in `netlify/content/default-current.json`** (data, not code) — edit that JSON to change an
issue; the renderer falls back to generic defaults for anything absent. See
[docs/OPERATIONS.md](docs/OPERATIONS.md) "Editing the default brief's copy".

The **trends dashboard** carries two more **data-not-code** content files, re-curated monthly off
each fresh build (see OPERATIONS.md "Dashboard signals"): `netlify/content/voice_of_user.json`
(curated respondent verbatims for the "Voice of the user" rotator) and
`netlify/content/ux_signals.json` (the editorial read per Helio comparison, shown beneath its chart
alongside a **deterministic** variant-frontrunner line). Both degrade gracefully — absent/empty falls
back to computed/harvested output. The math is computed; these files are the editorial read and must
not invent certainty beyond the evidence.

**Engagement tracking** is opt-in and split across two layers. Site-wide page analytics is GA4
(`analyticsSnippet()` in `netlify/dashboard_theme.js`, spliced into every HTML-producing renderer's
`<head>` — no-op until a real Measurement ID replaces the `GA_MEASUREMENT_ID` placeholder); GA4's own
console is the dashboard for it, there's no on-site reflection. Email open/click tracking is
per-recipient and opt-in via the Apps Script sender's `GA_MEASUREMENT_ID` Script Property: tracked
links go straight to the frozen issue with the recipient's opaque token (`rid`) + `utm_content`, and
opens are a GA4 collection hit — so it all lands in GA4, with no redirect or sign-in in the click path.
(The older `TRACKING_BASE_URL` Web App mode can't work here: the Pure Workspace won't allow "Anyone"
access.) Per-person open/click rates live **only** in the private `RecipientEngagement` tab that
`buildRecipientEngagement()` builds in the Recipients spreadsheet (GA4 Data API + `EmailEvents`,
`GA_PROPERTY_ID`) — never in the repo or on the site. See
[appsscript/README.md "Engagement tracking"](appsscript/README.md#engagement-tracking-opens--clicks-opt-in).
Its **aggregate-only** output (no names/emails) is transcribed monthly into
`netlify/content/email_engagement.json` (same data-not-code pattern as the dashboard signals above)
and rendered at the password-gated `/analytics/` page (`netlify/render_analytics_dashboard.js`) — the
password gate is a client-side deterrent only (GitHub Pages has no server-side auth), which is exactly
why per-recipient identity never reaches this file or that page.

## Conventions & guardrails

- **Generated artifacts are not committed.** All of `publish/` and fetched `deck_artifacts/`
  are rebuilt; they're gitignored. The homepage `publish/index.html` is now **generated** too —
  it's the trends dashboard (`render_trends_dashboard.js`, the build's last writer of
  `index.html`). `output/` holds committed legacy sample data used as test fixtures.
  **Exception — the Helio thumbnail cache is committed:** `assets/helio_thumbnails/<asset-id>.webp`
  is a self-hosted, content-addressed cache so the dashboard's hover-screenshots survive Helio's
  time-signed-URL expiry. `scripts/cache_helio_thumbnails.py` downloads + compresses each thumbnail
  once and rewrites `trends.json` to the local copy; the Pages workflow commits new cache files back
  to `main`. Don't hand-edit it — it's grown by the build. See OPERATIONS.md "Helio thumbnail cache".
- **Branded pages share one theme.** `netlify/dashboard_theme.js` is the single source of the
  branded look (light/dark CSS variables, the collapsible hover-expand icon sidebar, the theme
  toggle). The dashboard (homepage), `render_sitemap.js`, the issues archive
  (`publish_issue_archives.js`), the activity log (`render_stage2_marketing_current.js`), and the
  analytics page (`render_analytics_dashboard.js`) all pull from it. Nav links are **relative**
  with a per-page `prefix` (`""` root, `"../"` one level deep) to survive the Pages subpath. SVG
  chart fills are CSS variables so charts follow the theme.
- **Prefer post-generation static rewriting over editing the API render module**
  (`netlify/api.js`, imported at build time by `generate_static_newsletters.js` to emit the
  static API JSON). There is no live/serverless API — the site is **static on GitHub Pages**
  (the Netlify integration and serverless functions were removed).
- **Do not introduce a React/Vite build path.** On-brand styling is ported into the static
  HTML writer (`render_stage2_default_current.js`) on purpose.
- **Frozen issues are immutable.** Approved months live in `issues/YYYY-MM/` and `history/`
  (committed) and are republished verbatim every build — apart from one publish-time pass in
  `publish_issue_archives.js` that re-points their `../` asset paths for the deeper archive location
  and adds the hero mesh to older mastheads (published copies only; the committed files never
  change). Don't edit a frozen archive unless explicitly asked. Freeze via `node netlify/freeze_issue_snapshot.js . YYYY-MM`.
- **JSON artifacts ship in both underscore and hyphenated forms** (`deck_content.json` +
  `deck-content.json`) — keep the aliasing intact (`fix_static_aliases.js`).
- **Generated links must be relative** (`newsletter/default.html`), never root-relative, so
  they survive the GitHub Pages `/<repo>/` subpath.
- **Confidence labels** are exactly `Low/Medium/High confidence` and must reflect evidence,
  not preference. Reserve **High** for corroborated evidence.

## High-risk areas

- Stage-2 renderers: avoid reintroducing hardcoded Issue-01 copy.
- Email CTAs: never point distribution email at the mutable `/newsletter/default.html` —
  always the frozen `/issues/YYYY-MM/default.html`.
- Mobile email: test the small breakpoint for horizontal scroll.
- Build freshness: a green build ≠ fresh data. Check `refresh_manifest.json`
  `source_fetch_method` before interpreting content (see OPERATIONS.md).

## Secrets policy

Never paste or commit credentials, OAuth refresh tokens, client secrets, `.env` values,
private keys, or recipient spreadsheets. The Notion source is a **public page** fetched via
the `SOURCE_URL` secret (no Notion API token or database id is used). Google deck fetch needs
a `drive.readonly` OAuth token. The Pages deploy (`deploy-pages.yml`) reads secrets
`SOURCE_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN`,
`HELIO_APP_ID`, `HELIO_API_TOKEN`, `ANALYTICS_DASHBOARD_PASSWORD_HASH`, and the variable
`GOOGLE_FETCH_LIMIT`. `ANALYTICS_DASHBOARD_PASSWORD_HASH` is a **SHA-256 hex digest of the
`/analytics/` dashboard password — never the plaintext** — baked into
`publish/analytics/index.html` at build time (see `netlify/render_analytics_dashboard.js`);
compute it with `shasum -a 256` or `crypto.createHash("sha256")`, never commit the password
itself. `GOOGLE_REFRESH_TOKEN`
should be a long-lived token from a published (Production/Internal) OAuth app — it does not need
monthly rotation; see [docs/OPERATIONS.md](docs/OPERATIONS.md) "Google auth". `HELIO_APP_ID` /
`HELIO_API_TOKEN` are the Enterprise public-API pair (`X-API-ID`/`X-API-TOKEN`) used by
`everpure_helio_ingest.py` for Helio report **config/integrity** provenance (Tier B-lite:
sample size + question count) **and** the deep report data (Tier B): per-variant UX-metric scores
plus verbatim participant quotes via the AI-friendly `GET /tests/:id/report?include=…` endpoint
Helio published (docs 2026-06, which superseded the old config-only `/responses`-504 limitation).
Issued in Helio Org Settings → Administration, never committed. The deep parser is defensive
(records observed `top_keys` in `helio_fetch_status.json`) and **non-blocking**: it degrades deep →
config-only → Tier A on any failure. Helio **compare** share pages (Tier A, the headline metric
deltas) are public and need no auth.

## Environment notes

- Local venv is Python 3.9; CI uses 3.12. Code targets **3.9+** (the lint/typecheck config
  is pinned to the 3.9 floor so it never suggests 3.10-only syntax that would crash locally).
- If `.venv` breaks with a "bad interpreter" error (it was created at an old path), recreate
  it: `python3 -m venv .venv && .venv/bin/python -m pip install -r requirements.txt`.
- The Node renderers are plain CommonJS using only Node built-ins (no runtime npm deps);
  `node_modules/` is dev-tooling only.
- Typecheck is intentionally **lenient** — Pyright `basic` mode and `tsc --checkJs` with
  `strict: false`. It's there to catch real bugs, not to force a typed migration.
