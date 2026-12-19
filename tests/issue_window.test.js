"use strict";

// Per-issue research window (netlify/issue_window.js + netlify/content/issue_window.json): an issue
// can cover a custom date range instead of the 30 days up to the latest research week. The window
// only applies while the latest week falls inside it, so the next cycle reverts to 30 days.

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { loadIssueWindow, rangeLabel } = require("../netlify/issue_window");
const { windowMonth } = require("../netlify/apply_evidence_pack_overrides");

const ROOT = path.resolve(__dirname, "..");
const DECEMBER = { issue_month: "2026-12", since: "2026-10-17", until: "2026-12-16" };

function windowFile(cfg) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "issue-window-"));
  const file = path.join(dir, "issue_window.json");
  fs.writeFileSync(file, typeof cfg === "string" ? cfg : JSON.stringify(cfg));
  return file;
}
const NO_WINDOW = path.join(os.tmpdir(), "no-such-issue-window.json");

test("loadIssueWindow applies only while the latest week is inside the window", () => {
  const file = windowFile(DECEMBER);
  const win = loadIssueWindow("2026-12-10", file);
  assert.deepStrictEqual(win, {
    issue_month: "2026-12",
    since: "2026-10-17",
    until: "2026-12-16",
    days: 61,
    label: "61d",
    range_label: "Oct 17 – Dec 16",
  });
  assert.ok(loadIssueWindow("2026-10-17", file), "since is inclusive");
  assert.ok(loadIssueWindow("2026-12-16", file), "until is inclusive");
  // a record logged after `until` but still in the issue month keeps the window (the freeze is later)
  assert.ok(loadIssueWindow("2026-12-17", file), "a late-December record doesn't drop the window");
  assert.strictEqual(loadIssueWindow("2027-01-07", file), null, "next cycle reverts to 30 days");
  assert.strictEqual(loadIssueWindow("2026-10-15", file), null);
  assert.strictEqual(loadIssueWindow(null, file), null);
  assert.strictEqual(loadIssueWindow("2026-12-10", NO_WINDOW), null);
  assert.strictEqual(loadIssueWindow("2026-12-10", windowFile("{not json")), null);
  assert.strictEqual(
    loadIssueWindow("2026-12-10", windowFile({ since: "2026-12-16", until: "2026-10-17" })),
    null
  );
  // issue_month defaults to the month the window ends in
  assert.strictEqual(
    loadIssueWindow("2026-12-10", windowFile({ since: "2026-10-17", until: "2026-12-16" }))
      .issue_month,
    "2026-12"
  );
  assert.strictEqual(rangeLabel("2026-12-01", "2027-01-31"), "Dec 1, 2026 – Jan 31, 2027");
});

test("the committed window is the 2026-12 year-end wrap-up", () => {
  const win = loadIssueWindow("2026-12-10");
  assert.ok(win, "netlify/content/issue_window.json should be active for the Dec 10 week");
  assert.strictEqual(win.issue_month, "2026-12");
  assert.strictEqual(win.since, "2026-10-17"); // the day after Issue 07 went out
});

function packsFixture() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "issue-window-packs-"));
  const data = path.join(tmp, "data");
  fs.mkdirSync(data, { recursive: true });
  // Latest week Dec 10 → the 30-day cutoff is Nov 10.
  fs.writeFileSync(
    path.join(data, "weeks.json"),
    JSON.stringify([
      { week_date: "2026-10-08", content_groups: {} },
      { week_date: "2026-12-10", content_groups: {} },
    ])
  );
  fs.writeFileSync(path.join(data, "deck_content.json"), "[]");
  const entry = (id, title, week) => ({
    compare_id: id,
    derived_title: title,
    deck_file_id: `deck-${id}`,
    slide_text_excerpt: "Visitors compared the two pages side by side.",
    associated_weeks: [week],
    variants: [{ name: "A" }, { name: "B" }],
    metrics: [],
  });
  fs.writeFileSync(
    path.join(data, "helio_evidence.json"),
    JSON.stringify({
      evidence: [
        entry("cmp-oct", "Pricing Page A vs Pricing Page B", "2026-10-22"), // window only
        entry("cmp-early", "Careers Page A vs Careers Page B", "2026-10-08"), // neither
        entry("cmp-dec", "Support Page A vs Support Page B", "2026-12-03"), // both
      ],
    })
  );
  return { tmp, data };
}

function buildPacks(windowPath) {
  const { tmp, data } = packsFixture();
  execFileSync("node", [path.join(ROOT, "netlify", "build_evidence_packs.js"), tmp], {
    stdio: "pipe",
    env: { ...process.env, ISSUE_WINDOW_FILE: windowPath },
  });
  return JSON.parse(fs.readFileSync(path.join(data, "evidence_packs_default_30d.json"), "utf8"));
}

test("build_evidence_packs.js selects the issue's packs by the window when one is active", () => {
  const withWindow = buildPacks(windowFile(DECEMBER));
  assert.deepStrictEqual(withWindow.packs.map((p) => p.concept_title).sort(), [
    "Pricing Page A vs Pricing Page B",
    "Support Page A vs Support Page B",
  ]);
  assert.deepStrictEqual(withWindow.window, {
    days: 61,
    start: "2026-10-17",
    end: "2026-12-16",
    issue_month: "2026-12",
    range_label: "Oct 17 – Dec 16",
  });
  assert.strictEqual(windowMonth(withWindow), "2026-12");

  const thirtyDay = buildPacks(NO_WINDOW);
  assert.deepStrictEqual(
    thirtyDay.packs.map((p) => p.concept_title),
    ["Support Page A vs Support Page B"],
    "without a window file the 30-day cutoff (Nov 10) still applies"
  );
  assert.strictEqual(thirtyDay.window.days, 30);
});

test("evidence-pack overrides match a window's issue month, not the latest week's", () => {
  assert.strictEqual(
    windowMonth({ latest_week_date: "2026-11-19", window: { issue_month: "2026-12" } }),
    "2026-12"
  );
  assert.strictEqual(
    windowMonth({ latest_week_date: "2026-11-19", window: { days: 30 } }),
    "2026-11"
  );
});

function render({ weeks, windowPath, content = {} }) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "issue-window-render-"));
  const data = path.join(tmp, "data");
  fs.mkdirSync(data, { recursive: true });
  fs.mkdirSync(path.join(tmp, "newsletter"), { recursive: true });
  fs.writeFileSync(
    path.join(data, "weeks.json"),
    JSON.stringify(weeks.map((d) => ({ week_date: d, content_groups: {} })))
  );
  fs.writeFileSync(
    path.join(data, "evidence-packs-default-30d.json"),
    JSON.stringify({ packs: [] })
  );
  const contentFile = path.join(tmp, "content.json");
  fs.writeFileSync(contentFile, JSON.stringify({ executive_summary: "Summary.", ...content }));
  execFileSync("node", [path.join(ROOT, "netlify", "render_stage2_default_current.js"), tmp], {
    stdio: "pipe",
    env: { ...process.env, STAGE2_CONTENT_FILE: contentFile, ISSUE_WINDOW_FILE: windowPath },
  });
  return {
    json: JSON.parse(fs.readFileSync(path.join(tmp, "newsletter", "default.json"), "utf8")),
    html: fs.readFileSync(path.join(tmp, "newsletter", "default.html"), "utf8"),
  };
}

test("the newsletter labels a windowed issue by its range and numbers issues in order", () => {
  const { json, html } = render({
    weeks: ["2026-10-08", "2026-10-22", "2026-11-19", "2026-12-10"],
    windowPath: windowFile(DECEMBER),
  });
  assert.strictEqual(json.window, "61d");
  assert.deepStrictEqual(json.window_range, { since: "2026-10-17", until: "2026-12-16" });
  assert.strictEqual(json.title, "Everpure research roundup (61d)");
  assert.strictEqual(json.summary.week_count_30d, 3, "only the three weeks inside the window");
  // Seven issues (2026-04..10) are frozen before December, and November was skipped: Issue 08.
  assert.deepStrictEqual(json.issue, { number: "08", label: "Issue 08", date: "December 2026" });
  assert.ok(html.includes('<div class="cycle-note">61-day research cycle · Oct 17 – Dec 16</div>'));
  assert.ok(html.includes('<div class="monthly-tag">Monthly</div>'));
});

test("content.masthead overrides the masthead and footer labels", () => {
  const { html } = render({
    weeks: ["2026-12-10"],
    windowPath: windowFile(DECEMBER),
    content: {
      title: "Everpure year-end research roundup",
      masthead: {
        tag: "Year-end",
        cycle_note: "Oct 17 – Dec 16 · the whole back half",
        series: "Year-End Research Roundup",
      },
    },
  });
  assert.ok(html.includes('<div class="monthly-tag">Year-end</div>'));
  assert.ok(html.includes('<div class="cycle-note">Oct 17 – Dec 16 · the whole back half</div>'));
  assert.ok(html.includes("<span>Year-End Research Roundup · Issue 08 · December 2026</span>"));
});

test("without a window the newsletter keeps the 30-day labels, and past issue numbers hold", () => {
  const { json, html } = render({ weeks: ["2026-07-30", "2026-08-20"], windowPath: NO_WINDOW });
  assert.strictEqual(json.window, "30d");
  assert.strictEqual(json.window_range, undefined);
  assert.strictEqual(json.title, "Everpure monthly research roundup (30d)");
  assert.deepStrictEqual(json.issue, { number: "05", label: "Issue 05", date: "August 2026" });
  assert.ok(html.includes('<div class="cycle-note">30-day research cycle</div>'));
  assert.ok(html.includes("<span>Monthly Research Roundup · Issue 05 · August 2026</span>"));
});

test("content.year_in_review renders a closing band in the HTML, markdown, and JSON", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "issue-window-yir-"));
  const data = path.join(tmp, "data");
  fs.mkdirSync(data, { recursive: true });
  fs.mkdirSync(path.join(tmp, "newsletter"), { recursive: true });
  fs.writeFileSync(path.join(data, "weeks.json"), JSON.stringify([{ week_date: "2026-12-10" }]));
  fs.writeFileSync(
    path.join(data, "evidence-packs-default-30d.json"),
    JSON.stringify({ packs: [] })
  );
  const contentFile = path.join(tmp, "content.json");
  fs.writeFileSync(
    contentFile,
    JSON.stringify({
      executive_summary: "Summary.",
      year_in_review: {
        title: "2026 in research",
        intro: "Eight issues & counting.",
        stats: [
          { value: "8", label: "issues" },
          { value: "", label: "dropped (no value)" },
        ],
        awards: [{ title: "Biggest glow-up", value: "26% → 83%", detail: "EDC sentiment" }],
        quote: { text: "I dont want to go on a scroll journey.", context: "A participant" },
        outro: "See you in 2027.",
      },
    })
  );
  execFileSync("node", [path.join(ROOT, "netlify", "render_stage2_default_current.js"), tmp], {
    stdio: "pipe",
    env: { ...process.env, STAGE2_CONTENT_FILE: contentFile, ISSUE_WINDOW_FILE: NO_WINDOW },
  });
  const read = (f) => fs.readFileSync(path.join(tmp, "newsletter", f), "utf8");
  const json = JSON.parse(read("default.json"));
  assert.strictEqual(json.year_in_review.stats.length, 1, "a stat without a value is dropped");
  const html = read("default.html");
  assert.ok(html.includes('<section id="year-in-review"'));
  assert.ok(html.includes("Eight issues &amp; counting."), "copy is escaped");
  assert.ok(
    html.includes('<span class="stat-value">8</span>'),
    "stat tiles count up like the masthead"
  );
  assert.ok(html.indexOf('id="year-in-review"') > html.indexOf('id="recommended-actions"'));
  assert.ok(read("default.md").includes("- **Biggest glow-up:** 26% → 83% — EDC sentiment"));
  // the band closes the issue: its outro, then the feedback line, come after everything else
  const band = html.slice(html.indexOf('id="year-in-review"'));
  assert.ok(band.indexOf('class="yir-outro">See you in 2027.') > band.indexOf("yir-quote"));
  assert.strictEqual((html.match(/class="feedback-note/g) || []).length, 1, "one feedback line");
  assert.ok(band.includes('class="feedback-note yir-feedback"'));
  const md = read("default.md");
  assert.ok(md.indexOf("See you in 2027.") < md.indexOf("Feedback: Have feedback"));

  // without the block there's no band
  fs.writeFileSync(contentFile, JSON.stringify({ executive_summary: "Summary." }));
  execFileSync("node", [path.join(ROOT, "netlify", "render_stage2_default_current.js"), tmp], {
    stdio: "pipe",
    env: { ...process.env, STAGE2_CONTENT_FILE: contentFile, ISSUE_WINDOW_FILE: NO_WINDOW },
  });
  assert.strictEqual(JSON.parse(read("default.json")).year_in_review, null);
  assert.ok(!read("default.html").includes('id="year-in-review"'));
  assert.ok(read("default.html").includes('<p class="feedback-note">'), "feedback stays put");
});

test("selection.max_findings lets a longer issue show up to 6 findings", () => {
  const titles = [
    "Alpha Page",
    "Bravo Page",
    "Charlie Page",
    "Delta Page",
    "Echo Page",
    "Foxtrot Page",
    "Golf Page",
  ];
  const pack = (title, i) => ({
    concept_key: title.toLowerCase(),
    concept_title: title,
    concept_display: title,
    weeks_seen: [`2026-12-0${(i % 9) + 1}`],
    first_seen_week: `2026-12-0${(i % 9) + 1}`,
    last_seen_week: `2026-12-0${(i % 9) + 1}`,
    occurrence_count: 1,
    deck_refs: [],
    source_refs: [],
    raw_finding_excerpts: [],
    comparison_cues: [],
    behavioral_signals: [],
  });
  const briefFor = (selection) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "issue-window-cap-"));
    const data = path.join(tmp, "data");
    fs.mkdirSync(data, { recursive: true });
    fs.mkdirSync(path.join(tmp, "newsletter"), { recursive: true });
    fs.writeFileSync(path.join(data, "weeks.json"), JSON.stringify([{ week_date: "2026-12-10" }]));
    fs.writeFileSync(
      path.join(data, "evidence-packs-default-30d.json"),
      JSON.stringify({ packs: titles.map(pack) })
    );
    const contentFile = path.join(tmp, "content.json");
    fs.writeFileSync(contentFile, JSON.stringify({ executive_summary: "Summary.", selection }));
    execFileSync("node", [path.join(ROOT, "netlify", "render_stage2_default_current.js"), tmp], {
      stdio: "pipe",
      env: { ...process.env, STAGE2_CONTENT_FILE: contentFile, ISSUE_WINDOW_FILE: NO_WINDOW },
    });
    return JSON.parse(fs.readFileSync(path.join(tmp, "newsletter", "default.json"), "utf8"));
  };
  const findingsFor = (selection) => briefFor(selection).surfaced_findings.map((f) => f.title);
  assert.strictEqual(
    findingsFor({ findings_preferred_order: titles }).length,
    4,
    "default ceiling"
  );
  assert.deepStrictEqual(
    findingsFor({ findings_preferred_order: titles, max_findings: 6 }),
    titles.slice(0, 6)
  );
  assert.strictEqual(
    findingsFor({ findings_preferred_order: titles, max_findings: 99 }).length,
    6,
    "never more than 6"
  );
  // selection.max_actions lifts the 5-action cap (to at most 8) so every topic keeps an action
  const actionsFor = (extra) =>
    briefFor({ findings_preferred_order: titles, max_findings: 6, ...extra }).next_actions.length;
  assert.strictEqual(actionsFor({}), 5, "default cap");
  assert.strictEqual(actionsFor({ max_actions: 6 }), 6);
  assert.ok(actionsFor({ max_actions: 99 }) <= 8, "never more than 8");
});

test("an executive summary split with blank lines renders as paragraphs with a lead", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "issue-window-summary-"));
  const data = path.join(tmp, "data");
  fs.mkdirSync(data, { recursive: true });
  fs.mkdirSync(path.join(tmp, "newsletter"), { recursive: true });
  fs.writeFileSync(path.join(data, "weeks.json"), JSON.stringify([{ week_date: "2026-12-10" }]));
  fs.writeFileSync(
    path.join(data, "evidence-packs-default-30d.json"),
    JSON.stringify({ packs: [] })
  );
  const contentFile = path.join(tmp, "content.json");
  const render = (summary) => {
    fs.writeFileSync(contentFile, JSON.stringify({ executive_summary: summary }));
    execFileSync("node", [path.join(ROOT, "netlify", "render_stage2_default_current.js"), tmp], {
      stdio: "pipe",
      env: { ...process.env, STAGE2_CONTENT_FILE: contentFile, ISSUE_WINDOW_FILE: NO_WINDOW },
    });
    const read = (f) => fs.readFileSync(path.join(tmp, "newsletter", f), "utf8");
    return { html: read("default.html"), md: read("default.md") };
  };
  const split = render("The lesson & the lead.\n\nThe proof.\n\nWhat's open.");
  assert.ok(split.html.includes('<p class="brief-para brief-lead">The lesson &amp; the lead.</p>'));
  assert.strictEqual((split.html.match(/class="brief-para/g) || []).length, 3);
  assert.ok(split.md.includes("The lesson & the lead.\n\nThe proof.\n\nWhat's open."));
  const single = render("One paragraph, as before.");
  assert.ok(!single.html.includes('class="brief-para'), "a single paragraph renders unchanged");
  assert.ok(single.html.includes("One paragraph, as before."));
});
