"use strict";

// netlify/finding_visuals.js: the abstract per-finding visuals (schematic + headline chart). These
// guard the brand and honesty rules: palette hex values only, no rotated text, bars from zero on a
// shared 0–100% scale, ranges drawn as a bar plus whisker, escaping, and graceful fallbacks.

const test = require("node:test");
const assert = require("node:assert");
const { renderFindingVisual, PALETTE } = require("../netlify/finding_visuals");

const BRAND_HEX = new Set(Object.values(PALETTE).map((h) => h.toUpperCase()));

const sample = {
  kind: "nav-menu",
  tabs: ["Platform & Products", "AI Data Readiness"],
  target: "Storage as a service",
  chart_title: "Found storage as a service",
  bars: [
    { label: "Platform & Products (round 3)", value: 70, focus: true },
    { label: "Separate Products tab (round 2)", range: [38, 46] },
  ],
  alt: "Found storage: 70% vs 38–46%",
  caption: "Helio menu tests <rounds 2 & 3>.",
};

test("renders a schematic and a chart, with only brand palette colours and no rotated text", () => {
  const html = renderFindingVisual(sample);
  assert.ok(html.startsWith('<figure class="finding-visual">'));
  assert.strictEqual((html.match(/<svg /g) || []).length, 2);
  for (const hex of html.match(/#[0-9A-Fa-f]{6}\b/g) || []) {
    assert.ok(BRAND_HEX.has(hex.toUpperCase()), `off-palette colour ${hex}`);
  }
  assert.ok(!/rotate\(/.test(html), "no rotated text");
  assert.ok(html.includes("Platform &amp; Products"), "labels are escaped");
  assert.ok(html.includes("<figcaption>Helio menu tests &lt;rounds 2 &amp; 3&gt;.</figcaption>"));
  assert.ok(html.includes('aria-label="Found storage: 70% vs 38–46%"'));
});

test("bars start at zero on a shared 0–100% scale; a range is a bar to its low end plus a whisker", () => {
  const html = renderFindingVisual(sample);
  const widths = [...html.matchAll(/<rect x="0" y="[\d.]+" width="([\d.]+)" height="18"/g)].map(
    (m) => Number(m[1])
  );
  assert.strictEqual(widths.length, 2);
  // 70% and the range's 38% low end, both on the same track
  assert.ok(Math.abs(widths[0] / widths[1] - 70 / 38) < 0.01, `ratio ${widths[0] / widths[1]}`);
  assert.ok(html.includes(">70%<"));
  assert.ok(html.includes(">38\u201346%<"));
  assert.ok(/<line x1="[\d.]+" y1="[\d.]+" x2="[\d.]+"/.test(html), "range whisker drawn");
  // focus bar in Pure Orange, comparison muted
  assert.ok(html.includes(`width="${widths[0]}" height="18" rx="2" fill="${PALETTE.orange}"`));
  assert.ok(html.includes(`width="${widths[1]}" height="18" rx="2" fill="${PALETTE.mute}"`));
});

test("a zero value draws no bar, and out-of-range values are dropped", () => {
  const html = renderFindingVisual({
    kind: "quote-card",
    chart_title: "t",
    bars: [
      { label: "zero", value: 0 },
      { label: "too big", value: 140 },
      { label: "bad range", range: [50, 20] },
      { label: "ok", value: 12 },
    ],
  });
  assert.ok(html.includes(">zero<") && html.includes(">0%<"));
  assert.ok(!html.includes("too big") && !html.includes("bad range"));
  assert.strictEqual((html.match(/height="18"/g) || []).length, 1, "only the 12% bar draws");
});

test("callouts render for label-expectation visuals", () => {
  const html = renderFindingVisual({
    kind: "buttons",
    buttons: ["See It in Action", "Try It Free"],
    callouts: [
      { icon: "play", value: "52%", label: "expected a recorded video", from: "See It in Action" },
      { icon: "install", value: "53%", label: "expected a trial to install", from: "Try It Free" },
    ],
  });
  assert.ok(html.includes(">52%<") && html.includes(">53%<"));
  assert.ok(html.includes("from \u201cTry It Free\u201d"));
});

test("unknown kinds draw no schematic; nothing usable renders nothing", () => {
  const chartOnly = renderFindingVisual({
    kind: "nope",
    chart_title: "t",
    bars: [{ label: "a", value: 5 }],
  });
  assert.strictEqual((chartOnly.match(/<svg /g) || []).length, 1);
  assert.strictEqual(renderFindingVisual({ kind: "nope" }), "");
  assert.strictEqual(renderFindingVisual(null), "");
  assert.strictEqual(renderFindingVisual("x"), "");
});

test("a topic's visual renders inside its finding card, after the quote and before the evidence", () => {
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const { execFileSync } = require("node:child_process");
  const ROOT = path.resolve(__dirname, "..");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "finding-visuals-render-"));
  fs.mkdirSync(path.join(tmp, "data"), { recursive: true });
  fs.mkdirSync(path.join(tmp, "newsletter"), { recursive: true });
  fs.writeFileSync(
    path.join(tmp, "data", "weeks.json"),
    JSON.stringify([{ week_date: "2026-12-10" }])
  );
  const pack = (title) => ({
    concept_key: title.toLowerCase(),
    concept_title: title,
    concept_display: title,
    weeks_seen: ["2026-12-03"],
    last_seen_week: "2026-12-03",
    occurrence_count: 1,
    deck_refs: [],
    source_refs: [],
    raw_finding_excerpts: [],
    comparison_cues: [],
    behavioral_signals: [],
  });
  fs.writeFileSync(
    path.join(tmp, "data", "evidence-packs-default-30d.json"),
    JSON.stringify({ packs: ["Alpha Page", "Bravo Page", "Charlie Page"].map(pack) })
  );
  const contentFile = path.join(tmp, "content.json");
  fs.writeFileSync(
    contentFile,
    JSON.stringify({
      executive_summary: "Summary.",
      selection: { findings_preferred_order: ["Alpha Page", "Bravo Page", "Charlie Page"] },
      topics: {
        bravo_page: {
          respondent_quote: "Real words.",
          visual: {
            kind: "quote-card",
            chart_title: "Trust",
            bars: [{ label: "Words", value: 74, focus: true }],
          },
        },
      },
    })
  );
  execFileSync("node", [path.join(ROOT, "netlify", "render_stage2_default_current.js"), tmp], {
    stdio: "pipe",
    env: {
      ...process.env,
      STAGE2_CONTENT_FILE: contentFile,
      ISSUE_WINDOW_FILE: path.join(tmp, "none.json"),
    },
  });
  const html = fs.readFileSync(path.join(tmp, "newsletter", "default.html"), "utf8");
  assert.strictEqual(
    (html.match(/<figure class="finding-visual">/g) || []).length,
    1,
    "only Bravo has a visual"
  );
  const card = html.slice(html.indexOf("BRAVO PAGE"), html.indexOf("CHARLIE PAGE"));
  assert.ok(card.indexOf("finding-quote") < card.indexOf("finding-visual"));
  assert.ok(card.indexOf("finding-visual") < card.indexOf("finding-columns"));
  const json = JSON.parse(fs.readFileSync(path.join(tmp, "newsletter", "default.json"), "utf8"));
  assert.strictEqual(
    json.surfaced_findings.find((f) => f.title === "Bravo Page").visual.kind,
    "quote-card"
  );
});
