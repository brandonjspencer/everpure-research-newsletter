#!/usr/bin/env node
const fs = require("fs");
const path = require("path");
const {
  stripLeadingConceptLabel,
  composeEvidenceSummary,
  extractRespondentQuote,
} = require("./text_utils");
const {
  FAVICON_LINK,
  analyticsSnippet,
  motionHead,
  heroMeshHead,
  HERO_MESH_CSS,
  HERO_MESH_DIV,
} = require("./dashboard_theme");
const { loadIssueWindow, inWindow } = require("./issue_window");
const { renderFindingVisual, FINDING_VISUAL_CSS } = require("./finding_visuals");

function ensureDir(p) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
}

function readJson(p, fallback) {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    return fallback;
  }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function deepMerge(base, override) {
  if (!isPlainObject(base)) return override === undefined ? base : override;
  if (!isPlainObject(override)) return override === undefined ? base : override;
  const out = { ...base };
  for (const key of Object.keys(override)) {
    out[key] = deepMerge(base[key], override[key]);
  }
  return out;
}

// GENERIC editorial fallbacks (safety net). The per-issue editorial copy lives in
// netlify/content/default-current.json and is layered on top via deepMerge.
const BUILT_IN_DEFAULTS = {
  // Masthead/footer labels. cycle_note defaults to the research window ("30-day research
  // cycle", or e.g. "61-day research cycle · Oct 17 – Dec 16" under a per-issue window).
  masthead: { tag: "Monthly", cycle_note: "", series: "Monthly Research Roundup" },
  note: "The next cycle should keep each active workstream tied to a concrete user behavior: what people understand, trust, find, choose, or feel ready to do next.",
  comparison_defaults: {
    statement_template:
      "{title} is best treated as a narrowed comparison problem: the next decision should protect the clearest user behavior rather than reopen broad creative exploration.",
    decision_criteria:
      "Choose the strongest direction based on first-glance comprehension, clarity of the next step, user confidence, and whether the page helps visitors complete the intended task.",
  },
  selection: {
    findings_preferred_order: [
      "EDC Blueprint Page",
      "Accelerate Live Stream",
      "Contextual Intelligence PDP",
      "Platform Diagram Update",
      "Webinar Landing Page",
      "Events Page",
    ],
    unresolved_preferred_order: [
      "Platform Diagram Update",
      "Webinar Landing Page",
      "EDC Blueprint Page",
      "Contextual Intelligence PDP",
      "Accelerate Live Stream",
    ],
  },
  topics: {},
};

let content = BUILT_IN_DEFAULTS;

function loadContent() {
  const contentFile =
    process.env.STAGE2_CONTENT_FILE || path.join(__dirname, "content", "default-current.json");
  if (!fs.existsSync(contentFile)) {
    console.warn(
      `[render_stage2_default_current] content file not found at ${contentFile}; using built-in generic defaults.`
    );
    content = BUILT_IN_DEFAULTS;
    return content;
  }
  content = deepMerge(BUILT_IN_DEFAULTS, readJson(contentFile, {}));
  return content;
}

loadContent();

function writeText(p, text) {
  ensureDir(p);
  fs.writeFileSync(p, text, "utf8");
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function daysAgo(dateStr, days) {
  const d = new Date(dateStr + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

function summarizeCounts(publishRoot) {
  // weeks_in_window/window follow a per-issue window (netlify/content/issue_window.json) when
  // one is active; week_count_30d keeps its name for compatibility.
  const weeks = readJson(path.join(publishRoot, "data", "weeks.json"), []);
  const conceptEvidence = readJson(
    path.join(publishRoot, "data", "concept-evidence-default-30d.json"),
    []
  );
  const weekDates = weeks
    .map((w) => w.week_date)
    .filter(Boolean)
    .sort();
  const latestWeekDate = weekDates.length ? weekDates[weekDates.length - 1] : null;
  const issueWindow = loadIssueWindow(latestWeekDate);
  const cutoff = latestWeekDate ? daysAgo(latestWeekDate, 29) : null;
  const weeks30d = issueWindow
    ? weeks.filter((w) => inWindow(w.week_date, issueWindow))
    : cutoff
      ? weeks.filter((w) => w.week_date && w.week_date >= cutoff)
      : weeks;
  return {
    latest_week_date: latestWeekDate,
    issue_window: issueWindow,
    week_count_30d: new Set(weeks30d.map((w) => w.week_date)).size,
    concept_evidence_count: Array.isArray(conceptEvidence)
      ? conceptEvidence.length
      : Array.isArray(conceptEvidence?.concepts)
        ? conceptEvidence.concepts.length
        : 0,
  };
}

const publishRoot = path.resolve(process.argv[2] || "publish");
const counts = summarizeCounts(publishRoot);
const generatedAt = new Date().toISOString();

// Concrete research signals (quotes, metrics, first-impression observations)
// live in concept-evidence, not the evidence-packs the findings are built from.
// Index them by topic so the EVIDENCE column can surface a real signal instead
// of restating the finding (the "hunch"). See pickBestEvidence in text_utils.
const conceptEvidenceCandidates = loadConceptEvidenceCandidates(publishRoot);

function loadConceptEvidenceCandidates(root) {
  const payload = readJson(path.join(root, "data", "concept-evidence-default-30d.json"), []);
  const concepts = asArray(payload.concepts || payload);
  const byKey = new Map();
  for (const concept of concepts) {
    const title = concept.concept_display || concept.concept_title || concept.concept_key;
    if (!title) continue;
    const key = topicKey(title);
    const candidates = [
      ...asArray(concept.matched_evidence),
      ...asArray(concept.clean_supporting_signals),
    ]
      .map((c) => (typeof c === "string" ? c : c && (c.text || c.line)))
      .filter(Boolean);
    if (!candidates.length) continue;
    const existing = byKey.get(key) || [];
    byKey.set(key, existing.concat(candidates));
  }
  return byKey;
}

function bestConceptEvidence(title, findingStatement) {
  const candidates = conceptEvidenceCandidates.get(topicKey(title)) || [];
  if (!candidates.length) return "";
  return composeEvidenceSummary(candidates, { title, findingStatement });
}

function bestRespondentQuote(title) {
  const candidates = conceptEvidenceCandidates.get(topicKey(title)) || [];
  if (!candidates.length) return "";
  return extractRespondentQuote(candidates);
}

function formatIssueDate(dateStr) {
  if (!dateStr) return "Current cycle";
  const normalized = String(dateStr).slice(0, 10);
  try {
    return new Date(normalized + "T00:00:00Z").toLocaleDateString("en-US", {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    });
  } catch {
    return "Current cycle";
  }
}

// Issues are numbered in order of publication: one more than the number of frozen issues
// (issues/YYYY-MM/) before this month, so a skipped month (2026-11) doesn't skip a number.
// Without the archive (e.g. a bare publish/ dir) it falls back to months since April 2026,
// the first issue.
function issueNumberForMonth(dateStr, issuesDir = path.join(__dirname, "..", "issues")) {
  if (!dateStr) return "01";
  const match = String(dateStr).match(/^(\d{4})-(\d{2})/);
  if (!match) return "01";
  const month = `${match[1]}-${match[2]}`;
  let frozen = [];
  try {
    frozen = fs.readdirSync(issuesDir).filter((d) => /^\d{4}-\d{2}$/.test(d));
  } catch {
    frozen = [];
  }
  const issue = frozen.length
    ? frozen.filter((d) => d < month).length + 1
    : Math.max(1, (Number(match[1]) - 2026) * 12 + (Number(match[2]) - 4) + 1);
  return String(issue).padStart(2, "0");
}

// A per-issue window names its month; otherwise the issue is the latest week's month.
const issueMonthDate = counts.issue_window
  ? `${counts.issue_window.issue_month}-01`
  : counts.latest_week_date || generatedAt.slice(0, 10);
const issueDate = formatIssueDate(issueMonthDate);
const issueNumber = issueNumberForMonth(issueMonthDate);
const issueLabel = `Issue ${issueNumber}`;

// Masthead/footer labels: content.masthead overrides, else the defaults with a cycle note that
// names the research window.
function mastheadLabels() {
  const m = content.masthead || BUILT_IN_DEFAULTS.masthead;
  const win = counts.issue_window;
  const pick = (v, fallback) => (typeof v === "string" && v.trim() ? v.trim() : fallback);
  return {
    tag: pick(m.tag, "Monthly"),
    cycle_note: pick(
      m.cycle_note,
      win ? `${win.days}-day research cycle · ${win.range_label}` : "30-day research cycle"
    ),
    series: pick(m.series, "Monthly Research Roundup"),
  };
}

function asArray(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload && Array.isArray(payload.items)) return payload.items;
  if (payload && Array.isArray(payload.concepts)) return payload.concepts;
  if (payload && Array.isArray(payload.records)) return payload.records;
  return [];
}

function cleanText(value) {
  return String(value || "")
    .replace(/\s+/g, " ")
    .trim();
}

function firstText(...values) {
  for (const value of values) {
    if (Array.isArray(value)) {
      const joined = value.map(cleanText).filter(Boolean).slice(0, 2).join(" ");
      if (joined) return joined;
    } else {
      const text = cleanText(value);
      if (text) return text;
    }
  }
  return "";
}

function normalizeConfidence(value) {
  const text = String(value || "").toLowerCase();
  if (text.includes("high")) return "high";
  if (text.includes("low") || text.includes("directional")) return "low";
  return "medium";
}

function titleFor(item) {
  return cleanText(
    item.title ||
      item.headline ||
      item.workstream ||
      item.theme ||
      item.test ||
      item.name ||
      "Research signal"
  );
}

function sourceFor(item) {
  if (item.source_href)
    return { label: item.source_label || "Source deck", href: item.source_href };
  const refs = asArray(item.source_refs || item.sourceRefs);
  const direct = refs.find(
    (ref) => ref && (ref.canonical_url || ref.deck_url || ref.url || ref.href)
  );
  if (direct)
    return {
      label: "Source deck",
      href: direct.canonical_url || direct.deck_url || direct.url || direct.href,
    };
  const deckRef = refs.find(
    (ref) => ref && (ref.deck_id || ref.deckId || ref.file_id || ref.fileId)
  );
  if (deckRef) {
    const id = deckRef.deck_id || deckRef.deckId || deckRef.file_id || deckRef.fileId;
    return { label: "Source deck", href: `https://docs.google.com/presentation/d/${id}/edit` };
  }
  return { label: null, href: null };
}

function uniqueByTitle(items) {
  const seen = new Set();
  const out = [];
  for (const item of items || []) {
    const key = titleFor(item).toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

function fallbackFindingStatement(title) {
  return `${title} is showing up as one of the clearest signals in the current 30-day research window. Treat this as a direction to validate, not a blanket launch recommendation.`;
}

function toFinding(item) {
  const source = sourceFor(item);
  const title = titleFor(item);
  return {
    title,
    finding_statement:
      stripLeadingConceptLabel(
        firstText(
          item.finding_statement,
          item.findingStatement,
          item.summary,
          item.evidence_snapshot,
          item.evidenceSnapshot
        ),
        title
      ) || fallbackFindingStatement(title),
    proof_point:
      stripLeadingConceptLabel(
        firstText(
          item.proof_point,
          item.proofPoint,
          item.evidence_snapshot,
          item.evidenceSnapshot,
          item.key_numbers,
          item.keyNumbers,
          item.supporting_signals,
          item.supportingSignals
        ),
        title
      ) ||
      "Evidence is present in the current weekly records, but the proof point should be tightened during the manual stage-2 review.",
    next_step:
      firstText(item.next_step, item.nextStep, item.recommendation, item.implication) ||
      "Define the specific decision this signal should inform, then validate the strongest direction in the next research round.",
    confidence: normalizeConfidence(
      item.confidence || item.confidence_level || item.confidenceLevel
    ),
    decision_status: cleanText(item.decision_status || item.decisionStatus || "iterate"),
    source_label: source.label,
    source_href: source.href,
  };
}

function toComparison(item) {
  const source = sourceFor(item);
  const title = titleFor(item);
  const statement =
    firstText(
      item.finding_statement,
      item.findingStatement,
      item.summary,
      item.evidence_snapshot,
      item.evidenceSnapshot
    ) || `${title} is best treated as a narrowed comparison problem in this issue.`;
  return {
    title,
    finding_statement: statement,
    decision_criteria:
      stripLeadingConceptLabel(
        firstText(
          item.decision_criteria,
          item.decisionCriteria,
          item.proof_point,
          item.proofPoint,
          item.evidence_snapshot,
          item.evidenceSnapshot
        ),
        title
      ) ||
      "Choose the strongest direction based on first-glance comprehension, user confidence, and clarity of the next step rather than preference alone.",
    next_step:
      firstText(item.next_step, item.nextStep, item.recommendation, item.implication) ||
      "Run one decisive comparison round with explicit winning criteria before expanding the design space again.",
    confidence: normalizeConfidence(
      item.confidence || item.confidence_level || item.confidenceLevel
    ),
    decision_status: cleanText(item.decision_status || item.decisionStatus || "watch"),
    source_label: source.label,
    source_href: source.href,
  };
}

function looksLikeComparison(item) {
  const text =
    `${titleFor(item)} ${item.finding_statement || ""} ${item.evidence_snapshot || ""}`.toLowerCase();
  return /\b(v1|v2|v3|r2|r3|baseline|comparison|variant|variation|versus|vs\.?|test)\b/.test(text);
}

function evidencePackPayload() {
  return (
    readJson(path.join(publishRoot, "data", "evidence-packs-default-30d.json"), null) ||
    readJson(path.join(publishRoot, "data", "evidence_packs_default_30d.json"), null) || {
      packs: [],
    }
  );
}

function readStatusPayload() {
  return readJson(path.join(publishRoot, "status.json"), {}) || {};
}

function deckContentCount(status) {
  const value =
    status?._meta?.deck_content_count ??
    status?.deck_content_count ??
    status?.deckContentCount ??
    0;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function cleanConceptTitle(value) {
  return cleanText(value)
    .replace(/^concept\s+/i, "")
    .replace(/^\d+\s*[-:–]\s*/i, "")
    .replace(/\s+baseline$/i, " baseline")
    .trim();
}

function topicKey(title) {
  const raw = cleanConceptTitle(title).toLowerCase();
  if (raw.includes("book filter") || raw.includes("this book")) return "this_book_filter";
  return canonicalTopicTitle(title)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
}

function hasSentenceShape(text) {
  const value = cleanText(text);
  return (
    value.length >= 42 &&
    /[.!?]/.test(value) &&
    /\b(should|because|users?|participants?|customers?|evidence|signal|clear|confusing|prefer|understand|confidence|friction|trust|choose|validated|direction)\b/i.test(
      value
    )
  );
}

function looksLabelOnly(text, title = "") {
  const value = cleanText(text);
  if (!value) return true;
  const normalized = value
    .toLowerCase()
    .replace(/^concept\s+/i, "")
    .replace(/^\d+\s*[-:–]\s*/i, "")
    .trim();
  const normalizedTitle = cleanConceptTitle(title).toLowerCase();
  if (normalizedTitle && normalized === normalizedTitle) return true;
  if (/^(concept\s*)?\d+\s*[-:–]\s*[a-z0-9\s/&()]+$/i.test(value)) return true;
  if (/^[a-z0-9\s/&()]+\s+v\d$/i.test(value)) return true;
  return !hasSentenceShape(value) && value.length < 48;
}

function sourceFromPack(pack) {
  const refs = asArray(pack.source_refs || pack.sourceRefs);
  const withDeck = refs.find(
    (ref) => ref && (ref.deck_file_id || ref.deck_id || ref.file_id || ref.deckFileId)
  );
  const id =
    withDeck?.deck_file_id ||
    withDeck?.deck_id ||
    withDeck?.file_id ||
    withDeck?.deckFileId ||
    asArray(pack.deck_refs)[0];
  if (id)
    return { label: "Source deck", href: `https://docs.google.com/presentation/d/${id}/edit` };
  return { label: null, href: null };
}

function groupEvidencePacks(packs) {
  const groups = new Map();
  for (const pack of packs || []) {
    const title = canonicalTopicTitle(
      pack.concept_title ||
        pack.concept_display ||
        pack.concept_key ||
        pack.title ||
        "Research signal"
    );
    const key = topicKey(title);
    if (!groups.has(key)) {
      groups.set(key, {
        title,
        weeks: new Set(),
        deckRefs: new Set(),
        sourceRefs: [],
        rawExcerpts: [],
        comparisonCues: new Set(),
        behavioralSignals: new Set(),
        occurrence_count: 0,
        first_seen_week: null,
        last_seen_week: null,
        statuses: new Set(),
        confidences: new Set(),
      });
    }
    const group = groups.get(key);
    for (const week of asArray(pack.weeks_seen)) if (week) group.weeks.add(week);
    for (const deck of asArray(pack.deck_refs)) if (deck) group.deckRefs.add(deck);
    for (const cue of asArray(pack.comparison_cues))
      if (cue) group.comparisonCues.add(String(cue).toLowerCase());
    for (const signal of asArray(pack.behavioral_signals))
      if (signal) group.behavioralSignals.add(String(signal).toLowerCase());
    for (const excerpt of asArray(pack.raw_finding_excerpts))
      if (excerpt) group.rawExcerpts.push(cleanText(excerpt));
    for (const ref of asArray(pack.source_refs || pack.sourceRefs))
      if (ref) group.sourceRefs.push(ref);
    group.occurrence_count += Number(
      pack.occurrence_count || asArray(pack.source_refs || pack.sourceRefs).length || 1
    );
    if (
      pack.first_seen_week &&
      (!group.first_seen_week || pack.first_seen_week < group.first_seen_week)
    )
      group.first_seen_week = pack.first_seen_week;
    if (
      pack.last_seen_week &&
      (!group.last_seen_week || pack.last_seen_week > group.last_seen_week)
    )
      group.last_seen_week = pack.last_seen_week;
    if (pack.rule_based_status) group.statuses.add(pack.rule_based_status);
    if (pack.rule_based_confidence)
      group.confidences.add(String(pack.rule_based_confidence).toLowerCase());
  }
  return [...groups.values()]
    .map((group) => ({
      ...group,
      weeks_seen: [...group.weeks].sort(),
      deck_refs: [...group.deckRefs],
      comparison_cues: [...group.comparisonCues],
      behavioral_signals: [...group.behavioralSignals],
      source_refs: group.sourceRefs,
      raw_finding_excerpts: [...new Set(group.rawExcerpts)].filter(Boolean),
    }))
    .sort((a, b) => {
      if (b.occurrence_count !== a.occurrence_count) return b.occurrence_count - a.occurrence_count;
      return String(b.last_seen_week || "").localeCompare(String(a.last_seen_week || ""));
    });
}

function weekPhrase(group) {
  const weeks = group.weeks_seen || [];
  if (!weeks.length) return "the current research cycle";
  if (weeks.length === 1) return "a recent weekly update";
  return `${weeks.length} weekly updates`;
}

function deckPhrase(group) {
  const count = (group.deck_refs || []).length;
  if (!count) return "without a linked findings deck";
  if (count === 1) return "with 1 linked findings deck";
  return `with ${count} linked findings decks`;
}

function groupSource(group) {
  return sourceFromPack({ source_refs: group.source_refs, deck_refs: group.deck_refs });
}

// Confidence labels are editorial evidence-readiness labels, not statistical confidence.
// High = ready to decide, Medium = ready to run a decisive next round, Low = real signal that still needs proof.
function confidenceForGroup(group, purpose = "track") {
  const weeks = asArray(group?.weeks_seen || []);
  const deckRefs = asArray(group?.deck_refs || []);
  const comparisonCues = asArray(group?.comparison_cues || []);
  const behavioralSignals = asArray(group?.behavioral_signals || []);
  const excerpts = asArray(group?.raw_finding_excerpts || group?.raw_excerpts || [])
    .map(cleanText)
    .filter((text) => text && !looksLabelOnly(text));
  const occurrenceCount = Number(group?.occurrence_count || 0);
  const titleText = String(group?.title || "");
  const allEvidenceText =
    `${titleText} ${behavioralSignals.join(" ")} ${excerpts.join(" ")}`.toLowerCase();

  const hasRepeatedSignal = weeks.length >= 2 || occurrenceCount >= 2;
  const hasSourceDetail = deckRefs.length >= 1 || excerpts.length >= 1;
  const hasDecisionShape =
    comparisonCues.length >= 1 ||
    /comparison|compare|v1|v2|variant|baseline|cta|label|messaging|registration|filter/i.test(
      titleText
    );
  const hasBehaviorOutcome =
    /users?|participants?|customers?|visitors?|readers?/.test(allEvidenceText) &&
    /understood|preferred|missed|struggled|trusted|clicked|selected|chose|completed|abandoned|hesitated|confused|clearer|friction/.test(
      allEvidenceText
    );
  const hasClearWinner =
    /clear winner|outperformed|ship|validated|ready to decide|ready to ship|stronger direction|confirmed/.test(
      allEvidenceText
    );

  if (
    purpose !== "unresolved" &&
    hasRepeatedSignal &&
    hasSourceDetail &&
    hasBehaviorOutcome &&
    hasClearWinner
  ) {
    return "high";
  }

  if (hasRepeatedSignal || hasDecisionShape || hasSourceDetail) {
    return "medium";
  }

  return "low";
}

function confidenceForCycle(groups) {
  const recurringCount = groups.filter(
    (group) => (group.weeks_seen || []).length >= 2 || Number(group.occurrence_count || 0) >= 2
  ).length;
  const decisionShapedCount = groups.filter((group) => confidenceForGroup(group) !== "low").length;
  if (recurringCount >= 3 && decisionShapedCount >= 3) return "medium";
  return "low";
}

function comparisonCriteriaForTopic(title) {
  return (
    content.topics[topicKey(title)]?.comparison?.decision_criteria ||
    "Choose the strongest direction based on comprehension, confidence, clarity of next step, and decision relevance rather than preference alone."
  );
}

function comparisonDirectionForTopic(title) {
  return (
    content.topics[topicKey(title)]?.comparison?.next_step ||
    "Use the next comparison round to choose a direction against explicit criteria rather than reopening broad exploration."
  );
}

function comparisonStatementForTopic(title, group) {
  return (
    content.topics[topicKey(title)]?.comparison?.finding_statement ||
    `${title} is a narrowed research track in ${weekPhrase(group)}. The next step should define the winning criteria before more variants are introduced.`
  );
}

function comparisonFromGroup(group) {
  const source = groupSource(group);
  return {
    title: group.title,
    finding_statement: comparisonStatementForTopic(group.title, group),
    decision_criteria: comparisonCriteriaForTopic(group.title),
    next_step: comparisonDirectionForTopic(group.title),
    confidence: confidenceForGroup(group, "comparison"),
    decision_status: "compare",
    source_label: source.label,
    source_href: source.href,
  };
}

function actionText(action) {
  if (typeof action === "string") return cleanText(action);
  return cleanText(
    action?.action ||
      action?.next_step ||
      action?.nextStep ||
      action?.recommendation ||
      action?.body ||
      action?.text ||
      action?.title ||
      action?.headline
  );
}

function actionTopic(action) {
  if (typeof action === "string") return "";
  return cleanText(
    action?.topic || action?.concept || action?.title || action?.scope || action?.category
  );
}

function isNewsletterSelfTestAction(item) {
  const text = `${actionTopic(item)} ${actionText(item)}`.toLowerCase();
  return (
    /\b(research roundup|newsletter)\b/.test(text) &&
    /\b(test|testing|validate|validation|research study|study)\b/.test(text)
  );
}

function isInternalOperationalAction(item) {
  const text = `${actionTopic(item)} ${actionText(item)}`.toLowerCase();
  return /\b(deck-content|deck content|deck ingestion|deck-ingestion|evidence extraction|evidence-quality|evidence quality|artifact|build|pipeline|renderer|rendering|publish|publishing|freeze|frozen|email|emailed|stage-2|stage 2|source traceability|extraction)\b/.test(
    text
  );
}

function topicAction(topic, action, scope = "") {
  return {
    topic: canonicalTopicTitle(topic || "Recommended action"),
    scope: cleanText(scope),
    action: cleanText(action),
  };
}

function actionFingerprint(text) {
  const value = cleanText(text).toLowerCase();
  if (/events?/.test(value) && /decision|scorecard|v1|v2|page/.test(value))
    return "events_decision";
  if (/homepage/.test(value) && /ai/.test(value)) return "homepage_ai_decision";
  if (/pathfinder/.test(value) && /cta|label/.test(value)) return "pathfinder_cta_decision";
  if (/webinar/.test(value) && /registration/.test(value)) return "webinar_registration_decision";
  if (/this book|book filter|reader filter/.test(value)) return "this_book_filter_decision";
  if (/virtualization/.test(value) && /campaign/.test(value))
    return "virtualization_campaign_decision";
  return value.replace(/[^a-z0-9]+/g, " ").trim();
}

function uniqueActions(actions) {
  const seen = new Set();
  const out = [];
  for (const item of actions) {
    const action = actionText(item);
    if (!action) continue;
    const key = actionFingerprint(`${actionTopic(item)} ${action}`);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    if (typeof item === "string") out.push(topicAction("Recommended action", action));
    else out.push({ ...item, action, topic: actionTopic(item) || "Recommended action" });
  }
  return out;
}

function uniquePublicValues(values) {
  const seen = new Set();
  const out = [];
  for (const raw of values || []) {
    const value = cleanText(raw);
    if (!value) continue;
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(value);
  }
  return out;
}

function isContaminatedPublicText(text) {
  const value = cleanText(text);
  if (!value) return true;
  if (
    /HTTPError|Client Error|Forbidden for url|Traceback|Exception:|sheets\.googleapis\.com|drive_csv_export|Data Comparison Framework/i.test(
      value
    )
  )
    return true;
  if (/\b(?:[A-Za-z0-9_-]{18,})\b/.test(value)) return true;
  if (/^https?:\/\//i.test(value)) return true;
  if (
    /^we have\s+(?:one|two|three|four|five|six|\d+)\s+new concept areas? to review for testing:?$/i.test(
      value
    )
  )
    return true;
  if (
    /^\s*(?:view findings deck|view concepts in figma|events page findings:?|webinar landing page:?|on deck)\s*$/i.test(
      value
    )
  )
    return true;
  return false;
}

function canonicalTopicTitle(title) {
  const original = cleanConceptTitle(title);
  const text = original.toLowerCase();
  if (/\bedc\b|enterprise data cloud|blueprint/.test(text)) return "EDC Blueprint Page";
  if (/accelerate/.test(text) && /live|stream|keynote/.test(text)) return "Accelerate Live Stream";
  if (/contextual intelligence/.test(text)) return "Contextual Intelligence PDP";
  if (/platform diagram|platform story/.test(text)) return "Platform Diagram Update";
  if (/webinar registration/.test(text)) return "Webinar Registration Page";
  if (/webinar landing/.test(text)) return "Webinar Landing Page";
  if (/events page|\bevents\b|event page/.test(text)) return "Events Page";
  if (/homepage ai/.test(text)) return "Homepage AI Messaging";
  if (/pathfinder/.test(text) && /cta|label/.test(text)) return "Pathfinder CTA Labels";
  if (/book filter|this book/.test(text)) return "Reader Filter: “This Book”";
  if (/virtualization/.test(text)) return "Virtualization Campaign";
  return original || "Research signal";
}

function publicEvidenceLines(group) {
  return uniquePublicValues(
    [
      ...(group.raw_finding_excerpts || []),
      ...(group.supporting_signals || []),
      ...(group.key_synthesis_signals || []),
      ...(group.source_refs || []).map((ref) => ref && ref.text),
    ]
      .map(cleanText)
      .filter((text) => text && !isContaminatedPublicText(text))
  );
}

function evidenceLineScore(line, group) {
  const text = cleanText(line);
  if (!text || isContaminatedPublicText(text)) return -100;
  let score = 0;
  if (/[.!?]/.test(text)) score += 2;
  if (/\b(users?|participants?|visitors?|readers?|customers?)\b/i.test(text)) score += 4;
  if (
    /\b(understand|recognize|need|needs|unclear|clearer|credible|useful|worth|engagement|improved?|increased?|outperformed|opportunity|communicate|value|trust|confidence|friction|differentiat|business value|watch live|assessment|workshop|platform story)\b/i.test(
      text
    )
  )
    score += 5;
  if (/\b\d{1,3}%\b/.test(text)) score += 2;
  if (text.length >= 45 && text.length <= 260) score += 2;
  if (text.length > 340) score -= 3;
  const title = cleanConceptTitle(group.title || "").toLowerCase();
  const titleTokens = title
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 4);
  if (titleTokens.some((t) => text.toLowerCase().includes(t))) score += 2;
  return score;
}

function bestEvidenceLine(group) {
  const ranked = publicEvidenceLines(group)
    .map((line) => ({ line, score: evidenceLineScore(line, group) }))
    .sort((a, b) => b.score - a.score || b.line.length - a.line.length);
  return ranked[0]?.line || "";
}

function topicSpecificFinding(title, evidenceLine) {
  const specific = content.topics[topicKey(title)]?.finding_statement;
  if (specific) return specific;
  const cleaned = stripLeadingConceptLabel(evidenceLine, title);
  return cleaned && cleaned.length >= 40
    ? cleaned
    : `${title} is active in the current research window, but the most useful takeaway is the decision it needs to clarify next.`;
}

function actionForTopic(title) {
  return (
    content.topics[topicKey(title)]?.next_step ||
    `Define the user behavior ${title} is meant to change, then run a focused validation pass with explicit success criteria.`
  );
}

// Recommended Actions must be an operational next step distinct from the
// Direction copy a Finding/Comparison already showed (they share a reader,
// minutes apart) - so this prefers a dedicated override before falling back
// to the same Direction text used elsewhere.
function recommendedActionForTopic(title) {
  return content.topics[topicKey(title)]?.recommended_action || actionForTopic(title);
}

function findingFromGroup(group) {
  const title = canonicalTopicTitle(group.title);
  const evidenceLine = bestEvidenceLine(group);
  const source = groupSource(group);
  const ov = content.topics[topicKey(title)]?.confidence_override;
  const confidence = ov || confidenceForGroup(group, "track");
  const decisionStatus = confidence === "high" ? "ready to decide" : "iterate";

  const findingStatement = topicSpecificFinding(title, evidenceLine);
  return {
    title,
    finding_statement: findingStatement,
    // EVIDENCE should show a concrete surfaced signal, not restate the finding:
    // prefer the curated per-topic line, then an auto-composed concept-evidence
    // signal, then the group's best line, then a generic fallback.
    proof_point:
      content.topics[topicKey(title)]?.proof_point ||
      bestConceptEvidence(title, findingStatement) ||
      stripLeadingConceptLabel(evidenceLine, title) ||
      `${title} appears in ${weekPhrase(group)} ${deckPhrase(group)}. Treat it as a current workstream until the next round shows clearer user behavior or preference signal.`,
    // Optional verbatim respondent quote: an explicit override (including "" to
    // deliberately suppress one, e.g. when no quote fits the finding's tone)
    // always wins; only fall back to auto-pulling one from the substrate when
    // the topic has no override at all.
    respondent_quote:
      content.topics[topicKey(title)]?.respondent_quote !== undefined
        ? content.topics[topicKey(title)].respondent_quote
        : bestRespondentQuote(title) || "",
    // Optional short qualifier (e.g. "baseline") so a quote carried forward from
    // an earlier test round isn't misread as feedback on the round just described.
    respondent_quote_context: content.topics[topicKey(title)]?.respondent_quote_context || "",
    visual: content.topics[topicKey(title)]?.visual || null,
    // Optional structured metrics, rendered as a scannable stat-chip grid above
    // the EVIDENCE prose so the numbers read at a glance instead of being buried
    // in a paragraph. Each: {label, value, compare?, compare_label?, good?
    // ("up"|"down", which direction is the win), note?, trend?: string[]}.
    metrics: content.topics[topicKey(title)]?.metrics || [],
    next_step: actionForTopic(title),
    confidence,
    decision_status: decisionStatus,
    source_label: source.label,
    source_href: source.href,
  };
}

function groupRankScore(group) {
  const last = group.last_seen_week || (group.weeks_seen || []).slice(-1)[0] || "";
  let score = Number(String(last).replace(/-/g, "")) || 0;
  score += Math.min(50, Number(group.occurrence_count || 0) * 5);
  score += publicEvidenceLines(group).length * 10;
  if (
    /edc|blueprint|accelerate|contextual|platform diagram|webinar|events/i.test(group.title || "")
  )
    score += 25;
  return score;
}

function eligibleGroups(groups) {
  const excluded = new Set(
    (content.selection.excluded_titles || []).map((title) => topicKey(title))
  );
  return uniqueByTitle(
    (groups || [])
      .filter((group) => group && group.title && !isContaminatedPublicText(group.title))
      .map((group) => ({ ...group, title: canonicalTopicTitle(group.title) }))
      .filter((group) => !excluded.has(topicKey(group.title)))
  ).sort((a, b) => groupRankScore(b) - groupRankScore(a));
}

function buildNarrativeFindings(groups, statusInfo) {
  const preferredOrder = content.selection.findings_preferred_order;
  // Default cap is 3 (the historical norm); a curator can list a 4th preferred
  // title when a cycle genuinely has that many well-evidenced findings, capped
  // at 4 so this doesn't grow unbounded from an accidental long list. A longer
  // issue (e.g. a multi-month window) can raise the ceiling to 6 with
  // selection.max_findings.
  const ceiling = Math.min(6, Math.max(4, Number(content.selection.max_findings) || 4));
  const maxFindings = Math.min(ceiling, Math.max(3, preferredOrder.length));
  const candidates = eligibleGroups(groups);
  const picked = [];
  for (const title of preferredOrder) {
    const group = candidates.find((g) => topicKey(g.title) === topicKey(title));
    if (group && picked.length < maxFindings) picked.push(findingFromGroup(group));
  }
  for (const group of candidates) {
    if (picked.length >= maxFindings) break;
    if (!picked.some((item) => topicKey(item.title) === topicKey(group.title)))
      picked.push(findingFromGroup(group));
  }
  return picked.slice(0, maxFindings);
}

function buildComparisons(groups, sourceComparisons, excludeTitles = []) {
  const excluded = new Set(excludeTitles.map((title) => topicKey(title)));
  const candidates = eligibleGroups(groups)
    .filter((group) => !excluded.has(topicKey(canonicalTopicTitle(group.title))))
    .filter((group) => {
      const text =
        `${group.title} ${(group.comparison_cues || []).join(" ")} ${publicEvidenceLines(group).join(" ")}`.toLowerCase();
      return /compare|comparison|variant|variation|v\d|baseline|outperformed|higher contrast|simpler layout|platform diagram|events/.test(
        text
      );
    })
    .slice(0, 2);
  return candidates.map((group) => {
    const source = groupSource(group);
    const title = canonicalTopicTitle(group.title);
    const override = content.topics[topicKey(title)] || {};
    return {
      title,
      finding_statement:
        override.comparison_statement ||
        content.comparison_defaults.statement_template.replace("{title}", title),
      decision_criteria:
        override.comparison_criteria || content.comparison_defaults.decision_criteria,
      next_step: actionForTopic(title),
      metrics: override.metrics || [],
      confidence: override.confidence_override || confidenceForGroup(group, "comparison"),
      decision_status: "compare",
      source_label: source.label,
      source_href: source.href,
    };
  });
}

function unresolvedQuestionForGroup(group) {
  const title = canonicalTopicTitle(group.title);
  const unresolved = content.topics[topicKey(title)]?.unresolved;
  if (unresolved)
    return {
      title,
      scope: unresolved.scope,
      question: unresolved.question,
    };
  return {
    title,
    scope: "Decision readiness",
    question: `What user behavior does ${title.toLowerCase()} need to clarify before it can become stronger decision guidance?`,
  };
}

function buildUnresolvedQuestions(groups, statusInfo) {
  const candidates = eligibleGroups(groups);
  const questions = [];
  const preferred = content.selection.unresolved_preferred_order;
  for (const title of preferred) {
    const group = candidates.find((g) => topicKey(g.title) === topicKey(title));
    if (group && questions.length < 3) questions.push(unresolvedQuestionForGroup(group));
  }
  for (const group of candidates) {
    if (questions.length >= 3) break;
    if (!questions.some((q) => topicKey(q.title) === topicKey(group.title)))
      questions.push(unresolvedQuestionForGroup(group));
  }
  return questions.slice(0, 3);
}

// Recommended Actions must cover the important findings, comparisons, and
// unresolved decision blockers already surfaced elsewhere in the issue - not
// independently re-rank the full eligible pool, which can pad the section
// with a topic the reader never saw a Finding/Comparison/Unresolved item for
// (an orphaned action with no upstream context).
// Five actions is the norm; a longer issue can raise it (to at most 8) with
// selection.max_actions so every surfaced topic keeps its next move.
function maxActions() {
  return Math.min(8, Math.max(5, Number(content.selection.max_actions) || 5));
}

function buildRecommendedActions(groups, statusInfo, sourceActions, topicTitles = []) {
  const orderedTitles = [...new Set(topicTitles.map((t) => canonicalTopicTitle(t)))];
  const candidates = eligibleGroups(groups);
  const actions = [];
  for (const title of orderedTitles) {
    const group = candidates.find((g) => topicKey(g.title) === topicKey(title));
    if (group) actions.push(topicAction(group.title, recommendedActionForTopic(group.title)));
  }
  return uniqueActions(actions)
    .filter((item) => !isNewsletterSelfTestAction(item) && !isInternalOperationalAction(item))
    .slice(0, maxActions());
}

function buildExecutiveSummaryFromBrief(findings, comparisons, unresolved) {
  const findingTitles = (findings || []).map((item) => item.title).slice(0, 4);
  const unresolvedTitles = (unresolved || [])
    .map((item) => item.title)
    .filter((title) => !findingTitles.includes(title))
    .slice(0, 2);
  if (findingTitles.length) {
    return `This month’s research is centered on ${findingTitles.join(", ")}. The strongest value is decision-shaping rather than broad launch approval: each track points to a clearer question about what users understand, trust, or know how to do next.${unresolvedTitles.length ? ` The next cycle should resolve the remaining uncertainty around ${unresolvedTitles.join(" and ")}.` : ""}`;
  }
  return "The current 30-day window is more useful for prioritizing what to test next than for making a broad rollout decision.";
}
function buildStage2Brief() {
  const sourcePath = path.join(publishRoot, "newsletter", "default.json");
  const source = readJson(sourcePath, {});
  const statusInfo = readStatusPayload();
  const sections = source.sections || {};
  const evidencePayload = evidencePackPayload();
  const evidencePacks = asArray(evidencePayload.packs || evidencePayload);
  const evidenceGroups = groupEvidencePacks(evidencePacks);

  const rawFindings = asArray(sections.top_findings).length
    ? asArray(sections.top_findings)
    : asArray(
        source.surfaced_findings ||
          sections.validated_findings ||
          source.sections?.validated_findings
      );

  const rawComparisons = [
    ...asArray(sections.comparison_tests),
    ...asArray(source.comparison_tests),
    ...asArray(sections.watch_items).filter(looksLikeComparison),
    ...asArray(sections.in_progress).filter(looksLikeComparison),
  ];

  const sourceFindings = uniqueByTitle(rawFindings)
    .map(toFinding)
    .filter(
      (item) =>
        !looksLabelOnly(item.finding_statement, item.title) &&
        !looksLabelOnly(item.proof_point, item.title)
    );

  const useSourceFindings = false;
  const surfacedFindings = useSourceFindings
    ? sourceFindings.slice(0, 3)
    : buildNarrativeFindings(evidenceGroups, statusInfo);

  const comparisonTests = buildComparisons(
    evidenceGroups,
    rawComparisons,
    surfacedFindings.map((item) => item.title)
  );
  const unresolvedQuestions = buildUnresolvedQuestions(evidenceGroups, statusInfo);
  const sourceActions = asArray(source.next_actions || sections.next_actions);
  const nextActions = buildRecommendedActions(evidenceGroups, statusInfo, sourceActions, [
    ...surfacedFindings.map((item) => item.title),
    ...comparisonTests.map((item) => item.title),
    ...unresolvedQuestions.map((item) => item.title),
  ]);
  const deckCount = deckContentCount(statusInfo);

  const executiveSummary =
    (typeof content.executive_summary === "string" && content.executive_summary.trim()) ||
    buildExecutiveSummaryFromBrief(surfacedFindings, comparisonTests, unresolvedQuestions);

  const note = content.note;

  const win = counts.issue_window;
  return {
    title:
      (typeof content.title === "string" && content.title.trim()) ||
      (win
        ? `Everpure research roundup (${win.label})`
        : "Everpure monthly research roundup (30d)"),
    generated_at: generatedAt,
    window: win ? win.label : "30d",
    ...(win ? { window_range: { since: win.since, until: win.until } } : {}),
    audience: "exec",
    tone: "strategic",
    issue: { number: issueNumber, label: issueLabel, date: issueDate },
    summary: {
      ...counts,
      evidence_pack_count: evidenceGroups.length,
      deck_content_count: deckCount,
    },
    executive_summary: executiveSummary,
    roundup_video:
      content.roundup_video && content.roundup_video.src ? content.roundup_video : null,
    year_in_review: yearInReview(content.year_in_review),
    surfaced_findings: surfacedFindings.length
      ? surfacedFindings
      : [
          toFinding({
            title: "Current research signal",
            finding_statement:
              "The current research window contains active signals, but each should be tied to a user behavior before it becomes decision guidance.",
            next_step:
              "Use the next research review to decide which signals are strong enough to guide a design, content, or product decision.",
          }),
        ],
    comparison_tests: comparisonTests,
    unresolved_questions: unresolvedQuestions,
    next_actions: nextActions.length
      ? nextActions
      : [
          topicAction(
            "Current research signals",
            "Review the refreshed evidence and promote only the strongest decision-relevant findings."
          ),
          topicAction(
            "Comparison tracks",
            "Use one focused comparison round for narrowed alternatives before choosing a direction."
          ),
          topicAction(
            "Unresolved workstreams",
            "Keep unresolved workstreams out of the findings section until the evidence is decision-grade."
          ),
        ],
    note,
  };
}

const brief = buildStage2Brief();

function labelConfidence(level) {
  switch (String(level || "").toLowerCase()) {
    case "high":
      return "High confidence";
    case "low":
      return "Low confidence";
    default:
      return "Medium confidence";
  }
}

function metricsMarkdown(metrics) {
  if (!metrics || !metrics.length) return [];
  const lines = metrics.map((m) => {
    const arrow = m.direction === "down" ? "▼" : m.direction === "up" ? "▲" : "";
    const compare = m.compare
      ? ` (${arrow} from ${m.compare}${m.compare_label ? ` ${m.compare_label}` : ""})`
      : m.note
        ? ` (${m.note})`
        : "";
    return `- **${m.label}: ${m.value}**${compare}`;
  });
  return [...lines, ""];
}

// Optional closing band for a year-end issue (content.year_in_review): stat tiles, a few
// "awards" (each a true, sourced fact from the year's issues), and a quote of the year.
// Returns null unless it has at least one stat, award, or quote.
const FEEDBACK_HTML =
  '<p class="feedback-note">Have feedback on how to improve the newsletter? Share it in <a href="https://purestorage.enterprise.slack.com/archives/C03NSK4PCHJ">#research-and-discovery</a>.</p>';
const FEEDBACK_MD =
  "Feedback: Have feedback on how to improve the newsletter? Share it in [#research-and-discovery](https://purestorage.enterprise.slack.com/archives/C03NSK4PCHJ).";

function yearInReview(raw) {
  if (!raw || typeof raw !== "object") return null;
  const str = (v) => (typeof v === "string" ? v.trim() : "");
  const stats = (Array.isArray(raw.stats) ? raw.stats : [])
    .map((x) => ({ value: str(x && x.value), label: str(x && x.label) }))
    .filter((x) => x.value && x.label);
  const awards = (Array.isArray(raw.awards) ? raw.awards : [])
    .map((x) => ({
      title: str(x && x.title),
      value: str(x && x.value),
      detail: str(x && x.detail),
    }))
    .filter((x) => x.title && (x.value || x.detail));
  const quote =
    raw.quote && str(raw.quote.text)
      ? { text: str(raw.quote.text), context: str(raw.quote.context) }
      : null;
  if (!stats.length && !awards.length && !quote) return null;
  return {
    title: str(raw.title) || "The year in research",
    intro: str(raw.intro),
    stats,
    awards,
    quote,
    outro: str(raw.outro),
  };
}

function renderYearInReviewMarkdown(y) {
  if (!y) return [];
  const out = [`## ${y.title}`, ""];
  if (y.intro) out.push(y.intro, "");
  for (const s of y.stats) out.push(`- **${s.value}** ${s.label}`);
  if (y.stats.length) out.push("");
  for (const a of y.awards) {
    out.push(`- **${a.title}:** ${[a.value, a.detail].filter(Boolean).join(" — ")}`);
  }
  if (y.awards.length) out.push("");
  if (y.quote) {
    out.push(`> “${y.quote.text}”`);
    if (y.quote.context) out.push(`> — ${y.quote.context}`);
    out.push("");
  }
  if (y.outro) out.push(y.outro, "");
  return out;
}

function renderYearInReviewHtml(y) {
  if (!y) return "";
  const parts = ['<section id="year-in-review" class="section section-dark year-review">'];
  parts.push('<div class="wrapper">');
  parts.push(sectionLabel(y.title));
  if (y.intro) parts.push(`<p class="yir-intro">${escapeHtml(y.intro)}</p>`);
  if (y.stats.length) {
    parts.push('<div class="yir-stats">');
    for (const s of y.stats) {
      parts.push(
        `<div class="yir-stat"><span class="stat-value">${escapeHtml(s.value)}</span><span class="yir-stat-label">${escapeHtml(s.label)}</span></div>`
      );
    }
    parts.push("</div>");
  }
  if (y.awards.length) {
    parts.push('<div class="yir-awards">');
    for (const a of y.awards) {
      parts.push(
        `<div class="yir-award"><div class="yir-award-title">${escapeHtml(a.title)}</div>${a.value ? `<div class="yir-award-value">${escapeHtml(a.value)}</div>` : ""}${a.detail ? `<p class="yir-award-detail">${escapeHtml(a.detail)}</p>` : ""}</div>`
      );
    }
    parts.push("</div>");
  }
  if (y.quote) {
    parts.push(
      `<blockquote class="yir-quote"><p>“${escapeHtml(y.quote.text)}”</p>${y.quote.context ? `<cite>${escapeHtml(y.quote.context)}</cite>` : ""}</blockquote>`
    );
  }
  if (y.outro) parts.push(`<p class="yir-outro">${escapeHtml(y.outro)}</p>`);
  // The band closes the issue, so the feedback line moves to its end.
  parts.push(FEEDBACK_HTML.replace('class="feedback-note"', 'class="feedback-note yir-feedback"'));
  parts.push("</div></section>");
  return parts.join("");
}

// The executive summary may be split into paragraphs with blank lines; the first of several
// renders as a slightly larger lead. A single paragraph renders as before.
function summaryParagraphs(text) {
  return String(text || "")
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

function summaryParagraphsHtml(text) {
  const paras = summaryParagraphs(text);
  if (paras.length <= 1) return escapeHtml(paras[0] || "");
  return paras
    .map((p, i) => `<p class="brief-para${i === 0 ? " brief-lead" : ""}">${escapeHtml(p)}</p>`)
    .join("");
}

function renderMarkdown(data) {
  const out = [];
  out.push(`# ${data.title}`);
  out.push("");
  out.push(`Generated ${data.generated_at} · ${data.window} · ${data.audience} · ${data.tone}`);
  out.push("");
  out.push("## Executive summary");
  out.push("");
  if (data.roundup_video) {
    out.push(
      `[▶ ${data.roundup_video.title || "Watch the video recap"}](${data.roundup_video.src})`
    );
    out.push("");
  }
  out.push(summaryParagraphs(data.executive_summary).join("\n\n"));
  out.push("");
  out.push("## Research Findings");
  out.push("");
  for (const item of data.surfaced_findings) {
    out.push(`### ${item.title}`);
    out.push("");
    out.push(item.finding_statement);
    out.push("");
    if (item.respondent_quote) {
      out.push(
        `> Respondent quote${item.respondent_quote_context ? ` (${item.respondent_quote_context})` : ""}: “${item.respondent_quote}”`
      );
      out.push("");
    }
    out.push("#### Evidence");
    out.push("");
    out.push(...metricsMarkdown(item.metrics));
    out.push(item.proof_point);
    out.push("");
    if (item.source_href) {
      out.push(`[${item.source_label || "Source deck"}](${item.source_href})`);
      out.push("");
    }
    out.push("#### Direction");
    out.push("");
    out.push(item.next_step);
    out.push("");
    out.push("#### Confidence");
    out.push("");
    out.push(labelConfidence(item.confidence));
    out.push("");
  }
  out.push("## Meaningful Comparisons");
  out.push("");
  for (const item of data.comparison_tests) {
    out.push(`### ${item.title}`);
    out.push("");
    out.push(item.finding_statement);
    out.push("");
    out.push("#### Criteria");
    out.push("");
    out.push(...metricsMarkdown(item.metrics));
    out.push(item.decision_criteria);
    out.push("");
    if (item.source_href) {
      out.push(`[${item.source_label || "Source deck"}](${item.source_href})`);
      out.push("");
    }
    out.push("#### Direction");
    out.push("");
    out.push(item.next_step);
    out.push("");
    out.push("#### Confidence");
    out.push("");
    out.push(labelConfidence(item.confidence));
    out.push("");
  }
  out.push("## What Is Still Unresolved");
  out.push("");
  for (const item of data.unresolved_questions) {
    const head = item.scope ? `**${item.title}** — ${item.scope}` : `**${item.title}**`;
    out.push(`- ${head}: ${item.question}`);
  }
  out.push("");
  out.push("## Recommended Actions");
  out.push("");
  for (const item of data.next_actions) {
    const topic = actionTopic(item);
    const action = actionText(item);
    out.push(topic ? `- **${topic}:** ${action}` : `- ${action}`);
  }
  out.push("");
  out.push("## Note");
  out.push("");
  out.push(data.note);
  out.push("");
  out.push(...renderYearInReviewMarkdown(data.year_in_review));
  out.push(FEEDBACK_MD);
  out.push("");
  return out.join("\n");
}

function sectionLabel(title) {
  return `<div class="section-label"><span class="section-title">${escapeHtml(title)}</span></div>`;
}

function confidenceBadge(level, dark = false) {
  const key = String(level || "").toLowerCase();
  const map = {
    high: {
      bg: dark ? "rgba(207,232,212,0.15)" : "rgba(90,99,89,0.12)",
      fg: dark ? "var(--mint-400)" : "var(--secondary)",
      dot: dark ? "var(--mint-400)" : "var(--secondary)",
      label: "High confidence",
    },
    medium: {
      bg: dark ? "rgba(213,93,29,0.14)" : "rgba(213,93,29,0.12)",
      fg: "var(--primary)",
      dot: "var(--primary)",
      label: "Medium confidence",
    },
    low: {
      bg: dark ? "rgba(255,245,227,0.12)" : "rgba(143,165,150,0.18)",
      fg: dark ? "rgba(255,245,227,0.72)" : "var(--muted-fg)",
      dot: dark ? "rgba(255,245,227,0.72)" : "var(--muted)",
      label: "Low confidence",
    },
  };
  const c = map[key] || map.medium;
  return `<div class="confidence" style="background:${c.bg};color:${c.fg};">${escapeHtml(c.label)}</div>`;
}

function sourceLinkInline(label, href, dark = false) {
  if (!href) return "";
  return `<a class="source-link-inline ${dark ? "source-link-inline--dark" : ""}" href="${escapeHtml(href)}" target="_blank" rel="noopener">${escapeHtml(label || "Source deck")} ↗</a>`;
}

// Renders a finding's optional structured metrics as a scannable stat-chip
// grid, so the numbers read at a glance instead of being buried in a
// paragraph. Per metric: `direction` ("up"|"down") is which way the number
// actually moved vs. `compare` - kept independent of `good` (was that move
// favorable) so a metric where a *decrease* is the win still renders
// correctly, not just the common "higher is better" case.
function renderStatChips(metrics, dark = false) {
  if (!metrics || !metrics.length) return "";
  const chips = metrics
    .map((m) => {
      const label = escapeHtml(m.label || "");
      const value = escapeHtml(m.value || "");
      let sub = "";
      if (m.compare) {
        const arrow = m.direction === "down" ? "▼" : m.direction === "up" ? "▲" : "→";
        const tone = m.good === false ? "bad" : m.good === true ? "good" : "flat";
        const compareLabel = m.compare_label ? ` ${escapeHtml(m.compare_label)}` : "";
        sub = `<div class="stat-chip-sub stat-chip-sub--${tone}">${arrow} from ${escapeHtml(m.compare)}${compareLabel}</div>`;
      } else if (m.note) {
        sub = `<div class="stat-chip-sub stat-chip-sub--good">${escapeHtml(m.note)}</div>`;
      }
      const trend =
        m.trend && m.trend.length
          ? `<div class="stat-chip-trend">${m.trend.map(escapeHtml).join(" → ")}</div>`
          : "";
      return `<div class="stat-chip"><div class="stat-chip-label">${label}</div><div class="stat-chip-value">${value}</div>${sub}${trend}</div>`;
    })
    .join("");
  return `<div class="stat-chips${dark ? " stat-chips--dark" : ""}">${chips}</div>`;
}

function renderFinding(item, idx, isLast) {
  const quote = item.respondent_quote;
  const sourceInline = sourceLinkInline(item.source_label, item.source_href);
  return `
  <div class="dispatch-finding ${isLast ? "is-last" : ""}">
    <div class="finding-row">
      <span class="finding-index">${String(idx + 1).padStart(2, "0")}</span>
      <div class="finding-title">${escapeHtml(item.title).toUpperCase()}</div>
      ${confidenceBadge(item.confidence)}
    </div>
    <p class="finding-copy${quote ? " finding-copy--quoted" : ""}">${escapeHtml(item.finding_statement)}${quote ? "" : ` ${sourceInline}`}</p>
    ${quote ? `<p class="finding-quote"><span class="finding-quote-label">Respondent quote${item.respondent_quote_context ? ` (${escapeHtml(item.respondent_quote_context)})` : ""}:</span> &ldquo;${escapeHtml(quote)}&rdquo; ${sourceInline}</p>` : ""}
    ${renderFindingVisual(item.visual)}
    <div class="finding-columns">
      <div class="finding-col evidence-col">
        <div class="mini-head"><span>EVIDENCE</span><div class="mini-line"></div></div>
        ${renderStatChips(item.metrics)}
        <p>${escapeHtml(item.proof_point)}</p>
      </div>
      <div class="finding-col direction-col">
        <div class="mini-head mini-head--accent"><span>DIRECTION</span><div class="mini-line"></div></div>
        <p>${escapeHtml(item.next_step)}</p>
      </div>
    </div>
  </div>`;
}

// src/poster are relative to the page ("../media/…" from /newsletter/); a frozen copy sits one
// level deeper in /issues/YYYY-MM/, and publish_issue_archives.js re-points it there.
function renderRoundupVideo(video) {
  if (!video || !video.src) return "";
  const poster = video.poster ? ` poster="${escapeHtml(video.poster)}"` : "";
  const label = escapeHtml(video.title || "Research Roundup video recap");
  const caption = video.caption ? `<figcaption>${escapeHtml(video.caption)}</figcaption>` : "";
  return `<figure class="roundup-video"><video controls playsinline preload="metadata"${poster} aria-label="${label}"><source src="${escapeHtml(video.src)}" type="video/mp4"></video>${caption}</figure>`;
}

function renderComparison(item, idx, isLast) {
  return `
  <div class="dispatch-finding dispatch-finding--dark ${isLast ? "is-last" : ""}">
    <div class="finding-row">
      <span class="finding-index finding-index--dark">${String(idx + 1).padStart(2, "0")}</span>
      <div class="finding-title finding-title--dark">${escapeHtml(item.title).toUpperCase()}</div>
      ${confidenceBadge(item.confidence, true)}
    </div>
    <p class="finding-copy finding-copy--dark">${escapeHtml(item.finding_statement)} ${sourceLinkInline(item.source_label, item.source_href, true)}</p>
    <div class="finding-columns finding-columns--dark">
      <div class="finding-col evidence-col evidence-col--dark">
        <div class="mini-head mini-head--dark"><span>CRITERIA</span><div class="mini-line mini-line--dark"></div></div>
        ${renderStatChips(item.metrics, true)}
        <p class="finding-copy-sub finding-copy-sub--dark">${escapeHtml(item.decision_criteria)}</p>
      </div>
      <div class="finding-col direction-col direction-col--dark">
        <div class="mini-head mini-head--accent-dark"><span>DIRECTION</span><div class="mini-line mini-line--dark"></div></div>
        <p class="finding-copy-sub finding-copy-sub--dark">${escapeHtml(item.next_step)}</p>
      </div>
    </div>
  </div>`;
}

function renderHtml(data) {
  const html = [];
  html.push("<!doctype html>");
  html.push('<html lang="en">');
  html.push("<head>");
  html.push('<meta charset="utf-8" />');
  html.push('<meta name="viewport" content="width=device-width, initial-scale=1" />');
  html.push(`<title>${escapeHtml(data.title)}</title>`);
  if (FAVICON_LINK) html.push(FAVICON_LINK);
  html.push(analyticsSnippet());
  html.push(motionHead("../"));
  html.push(heroMeshHead("../"));
  html.push('<link rel="preconnect" href="https://fonts.googleapis.com">');
  html.push('<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>');
  html.push(
    '<link href="https://fonts.googleapis.com/css2?family=Familjen+Grotesk:wght@400;500;600;700&display=swap" rel="stylesheet">'
  );
  html.push(`
<style>
:root {
  --font-family-primary: 'Familjen Grotesk', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
  --text-h1: 43px;
  --text-h2: 30px;
  --text-h3: 24px;
  --text-h4: 18px;
  --text-base: 16px;
  --text-label: 14px;
  --background: rgba(255,245,227,1);
  --foreground: rgba(45,42,39,1);
  --primary: rgba(213,93,29,1);
  --primary-fg: rgba(255,245,227,1);
  --orange-100: rgba(255,224,194,1);
  --mint-400: rgba(207,232,212,1);
  --sidebar: rgba(38,35,33,1);
  --sidebar-fg: rgba(255,245,227,1);
  --secondary: rgba(90,99,89,1);
  --muted: rgba(143,165,150,1);
  --muted-fg: rgba(90,99,89,1);
  --chart-4: rgba(189,103,61,1);
}
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: var(--background); color: var(--foreground); }
body { font-family: var(--font-family-primary); }
a { color: inherit; }
.wrapper { max-width: 760px; margin: 0 auto; padding: 0 48px; }
.masthead { background: var(--sidebar); color: var(--sidebar-fg); }
${HERO_MESH_CSS}
.meta-bar { display:flex; justify-content:space-between; align-items:center; padding:32px 0 24px; border-bottom:1px solid rgba(255,245,227,0.1); }
.meta-left, .meta-issue, .meta-date { font-size: var(--text-label); }
.meta-left { font-weight:700; color: rgba(255,245,227,0.38); letter-spacing:.12em; text-transform:uppercase; }
.meta-right { display:flex; align-items:center; gap:14px; }
.meta-issue { font-weight:700; color: var(--primary); letter-spacing:.1em; text-transform:uppercase; }
.meta-date { font-weight:400; color: rgba(255,245,227,0.38); }
.masthead-grid { display:grid; grid-template-columns:1fr auto; gap:0; }
.title-pane { position:relative; padding:44px 40px 44px 0; border-right:1px solid rgba(255,245,227,0.08); display:flex; flex-direction:column; justify-content:space-between; gap:32px; overflow:hidden; }
.ghost { position:absolute; right:-8px; bottom:-12px; font-size:160px; font-weight:700; color: rgba(255,245,227,0.04); line-height:1; letter-spacing:-.05em; }
.monthly-tag { display:inline-flex; align-items:center; gap:8px; font-size:var(--text-label); font-weight:700; color:var(--primary); letter-spacing:.14em; text-transform:uppercase; }
.monthly-tag::before { content:''; width:16px; height:2px; background:var(--primary); border-radius:1px; display:inline-block; }
.h1 { margin:0; font-size:52px; font-weight:500; line-height:.95; letter-spacing:-.03em; color:var(--sidebar-fg); }
.cycle-note { font-size:var(--text-label); color: rgba(255,245,227,0.28); }
.stats-grid { display:grid; grid-template-columns:1fr 1fr; width:280px; }
.stat { padding:24px 22px; display:flex; flex-direction:column; gap:6px; }
.stat:nth-child(2n) { border-left:1px solid rgba(255,245,227,0.08); }
.stat:nth-child(-n+2) { border-bottom:1px solid rgba(255,245,227,0.08); }
.stat:nth-child(odd) { background: rgba(255,245,227,0.02); }
.stat:nth-child(even) { background: rgba(255,245,227,0.015); }
.stat-value { font-size:28px; font-weight:700; color:var(--primary); line-height:1; letter-spacing:-.02em; }
.stat-label { font-size:var(--text-label); white-space:pre-line; color: rgba(255,245,227,0.38); line-height:1.4; }
.brief-band { background: var(--primary); border-bottom:2px solid var(--orange-100); }
.brief-grid { display:grid; grid-template-columns:120px 1fr; gap:0; }
.brief-sidebar { padding:56px 32px 56px 0; border-right:1px solid rgba(255,245,227,0.18); }
.brief-index { font-size:var(--text-label); font-weight:700; color:var(--primary-fg); opacity:0.4; letter-spacing:.16em; text-transform:uppercase; }
.brief-title { margin-top:6px; font-size:var(--text-base); font-weight:500; color:var(--primary-fg); opacity:0.55; }
.brief-copy { padding:56px 0 56px 40px; font-size:var(--text-h4); line-height:1.85; color:var(--primary-fg); }
.brief-para { margin:0 0 18px; line-height:1.7; }
.brief-para:last-child { margin-bottom:0; }
.brief-lead { font-size:1.3em; line-height:1.45; font-weight:500; margin-bottom:22px; }
.section { padding:68px 0 72px; }
.section-dark { background: var(--sidebar); color: var(--sidebar-fg); border-top:2px solid var(--orange-100); }
.section-mint { background: var(--mint-400); border-top:2px solid var(--orange-100); border-bottom:2px solid var(--orange-100); }
.section-label { display:flex; align-items:baseline; }
${FINDING_VISUAL_CSS}
.year-review .section-title { color: var(--sidebar-fg); }
.yir-intro { margin:20px 0 0; max-width:760px; font-size:var(--text-h4); line-height:1.75; color: rgba(255,245,227,0.82); }
.yir-stats { display:grid; grid-template-columns:repeat(auto-fit, minmax(110px, 1fr)); gap:0; margin-top:40px; border-top:1px solid rgba(255,245,227,0.14); border-left:1px solid rgba(255,245,227,0.14); }
.yir-stat { display:flex; flex-direction:column; gap:8px; padding:24px 22px; border-right:1px solid rgba(255,245,227,0.14); border-bottom:1px solid rgba(255,245,227,0.14); }
.yir-stat .stat-value { font-size:36px; }
.yir-stat-label { font-size:var(--text-label); color: rgba(255,245,227,0.6); line-height:1.45; }
.yir-awards { display:grid; grid-template-columns:repeat(2, minmax(0, 1fr)); gap:20px; margin-top:44px; }
.yir-award { padding:24px 24px 22px; border:1px solid rgba(255,245,227,0.14); border-radius:8px; background: rgba(255,245,227,0.03); }
.yir-award-title { font-size:var(--text-label); font-weight:700; letter-spacing:.14em; text-transform:uppercase; color: var(--orange-100); }
.yir-award-value { margin-top:10px; font-size:22px; font-weight:700; line-height:1.3; color: var(--sidebar-fg); }
.yir-award-detail { margin:10px 0 0; font-size:var(--text-base); line-height:1.65; color: rgba(255,245,227,0.72); }
.yir-quote { margin:44px 0 0; padding:0 0 0 24px; border-left:3px solid var(--primary); }
.yir-quote p { margin:0; font-size:var(--text-h4); line-height:1.7; color: var(--sidebar-fg); }
.yir-outro { margin:40px 0 0; font-size:var(--text-h4); line-height:1.7; color: var(--sidebar-fg); }
.yir-feedback { margin-top:28px; color: rgba(255,245,227,0.6); }
.yir-feedback a { color: var(--orange-100); }
.yir-quote cite { display:block; margin-top:10px; font-style:normal; font-size:var(--text-label); color: rgba(255,245,227,0.55); }
.section-title { font-size:var(--text-h2); font-weight:500; line-height:1.5; }
.findings { display:flex; flex-direction:column; gap:0; margin-top:40px; }
.dispatch-finding { padding-bottom:52px; margin-bottom:52px; border-bottom:2px solid var(--orange-100); }
.dispatch-finding.is-last { margin-bottom:0; border-bottom:none; }
.dispatch-finding--dark { border-bottom-color: rgba(255,245,227,0.18); }
.finding-row { display:flex; align-items:center; gap:16px; margin-bottom:16px; flex-wrap:wrap; }
.finding-index { font-size:var(--text-label); font-weight:700; color:var(--primary); opacity:0.7; letter-spacing:.16em; }
.finding-index--dark { color: rgba(255,224,194,0.72); }
.finding-title { flex:1; font-size:var(--text-base); font-weight:700; color:var(--foreground); letter-spacing:.06em; text-transform:uppercase; }
.finding-title--dark { color: var(--sidebar-fg); }
.confidence { display:inline-flex; align-items:center; gap:6px; padding:4px 10px; border-radius:4px; font-size:var(--text-label); font-weight:700; }
.dot { width:5px; height:5px; border-radius:50%; display:inline-block; }
.source-link-inline { display:inline; white-space:nowrap; font-size:0.72em; font-weight:600; color:var(--muted-fg); text-decoration:none; border-bottom:1px solid rgba(90,99,89,0.35); padding-bottom:1px; margin-left:8px; vertical-align:baseline; }
.source-link-inline:hover { color:var(--primary); border-bottom-color:var(--primary); }
.source-link-inline--dark { color:rgba(255,245,227,0.76); border-bottom-color:rgba(255,245,227,0.32); }
.source-link-inline--dark:hover { color:var(--orange-100); border-bottom-color:var(--orange-100); }
.finding-copy { margin:0 0 36px; font-size:var(--text-h4); line-height:1.82; }
.finding-copy--quoted { margin-bottom:16px; }
.finding-copy--dark { color: var(--sidebar-fg); }
.finding-quote { margin:0 0 36px; padding-left:16px; border-left:3px solid var(--orange-100); font-size:var(--text-base); line-height:1.7; font-style:italic; color:rgba(45,42,39,0.9); }
.finding-quote-label { font-style:normal; font-weight:700; color:var(--muted-fg); letter-spacing:.04em; text-transform:uppercase; font-size:0.78em; margin-right:6px; }
.finding-columns { display:grid; grid-template-columns:1fr 1fr; gap:0; }
.finding-columns--dark { column-gap:0; }
.finding-col p { margin:0; font-size:var(--text-base); line-height:1.7; }
.finding-copy-sub { margin:0; font-size:var(--text-base); line-height:1.7; }
.finding-copy-sub--dark { color: var(--sidebar-fg); }
.evidence-col { padding-right:32px; border-right:2px solid var(--orange-100); }
.evidence-col--dark { border-right-color: rgba(255,245,227,0.18); }
.direction-col { padding-left:32px; }
.mini-head { display:flex; align-items:center; gap:12px; margin-bottom:12px; }
.mini-head span { flex-shrink:0; font-size:var(--text-label); font-weight:700; color:var(--muted-fg); letter-spacing:.1em; text-transform:uppercase; }
.mini-head--accent span { color:var(--primary); }
.mini-head--dark span { color: rgba(255,245,227,0.58); }
.mini-head--accent-dark span { color: var(--primary); }
.mini-line { flex:1; height:1px; background:var(--orange-100); }
.mini-line--dark { background: rgba(255,245,227,0.18); }
.stat-chips { display:grid; grid-template-columns:1fr 1fr; gap:10px; margin-bottom:14px; }
.stat-chip { padding:12px 14px; background:rgba(213,93,29,0.05); border:1px solid var(--orange-100); border-radius:10px; }
.stat-chip-label { font-size:11px; font-weight:700; letter-spacing:.07em; text-transform:uppercase; color:var(--muted-fg); margin-bottom:5px; }
.stat-chip-value { font-size:26px; font-weight:700; line-height:1; letter-spacing:-.02em; color:var(--foreground); font-variant-numeric:normal; }
.stat-chip-sub { margin-top:5px; font-size:12px; font-weight:600; line-height:1.4; }
.stat-chip-sub--good { color:var(--secondary); }
.stat-chip-sub--bad { color:var(--primary); }
.stat-chip-sub--flat { color:var(--muted-fg); }
.stat-chip-trend { margin-top:4px; font-size:11px; color:var(--muted-fg); font-variant-numeric:tabular-nums; }
.stat-chips--dark .stat-chip { background:rgba(255,245,227,0.04); border-color:rgba(255,245,227,0.16); }
.stat-chips--dark .stat-chip-label, .stat-chips--dark .stat-chip-trend { color:rgba(255,245,227,0.6); }
.stat-chips--dark .stat-chip-value { color:var(--sidebar-fg); }
.stat-chips--dark .stat-chip-sub--good { color:var(--mint-400); }
.stat-chips--dark .stat-chip-sub--bad { color:rgba(240,135,79,1); }
.stat-chips--dark .stat-chip-sub--flat { color:rgba(255,245,227,0.6); }
.roundup-video { margin:0 0 28px; }
.roundup-video video { display:block; width:100%; aspect-ratio:16/9; border-radius:12px; background:var(--sidebar); box-shadow:0 18px 40px rgba(38,35,33,0.28); }
.roundup-video figcaption { margin-top:10px; font-size:var(--text-label); line-height:1.5; color:var(--primary-fg); opacity:0.75; }
.questions { display:grid; grid-template-columns:1fr 1fr 1fr; gap:0; margin-top:40px; }
.questions--two-up { grid-template-columns:1fr 1fr; }
.question { padding:36px 28px 36px 0; display:flex; flex-direction:column; gap:20px; }
.question + .question { padding-left:28px; border-left:2px solid rgba(90,99,89,0.2); }
.questions--two-up .question { border-left:none; padding-left:0; }
.questions--two-up .question:nth-child(even) { padding-left:28px; border-left:2px solid rgba(90,99,89,0.2); }
.questions--two-up .question:nth-child(n+3) { border-top:2px solid rgba(90,99,89,0.16); }
.question-num { font-size:72px; font-weight:700; color:var(--primary); opacity:0.45; line-height:1; letter-spacing:-.04em; }
.question-head { display:flex; flex-direction:column; gap:8px; }
.question-title { font-size:var(--text-label); font-weight:700; color:var(--muted-fg); letter-spacing:.07em; text-transform:uppercase; line-height:1.4; }
.question-scope { font-size:13px; font-weight:600; color:rgba(90,99,89,0.78); line-height:1.55; }
.question p { margin:0; font-size:var(--text-base); line-height:1.75; }
.actions { display:flex; flex-direction:column; gap:0; margin-top:40px; }
.action-row { display:grid; grid-template-columns:72px 1fr; gap:24px; align-items:start; padding:28px 0; border-bottom:2px solid var(--orange-100); }
.action-row:first-child { border-top:2px solid var(--orange-100); }
.action-index { font-size:40px; font-weight:700; color:var(--primary); opacity:.35; line-height:1; letter-spacing:-.03em; padding-top:4px; }
.action-content { display:flex; flex-direction:column; gap:10px; }
.action-topic { width:max-content; max-width:100%; padding:5px 8px 4px; background:rgba(213,93,29,0.10); border:1px solid var(--orange-100); border-radius:999px; font-size:10px; font-weight:700; color:var(--primary); letter-spacing:.08em; text-transform:uppercase; line-height:1.05; }
.action-scope { display:block; margin-top:-4px; font-size:13px; font-weight:600; color:var(--muted-fg); line-height:1.5; }
.action-row p { margin:0; font-size:var(--text-h4); line-height:1.75; }
.note { margin:48px 0 0; font-size:var(--text-label); line-height:1.75; color:var(--muted-fg); font-style:italic; }
.feedback-note { margin:16px 0 0; font-size:var(--text-label); line-height:1.75; color:var(--muted-fg); }
.feedback-note a { color:var(--primary); font-weight:700; text-decoration:none; }
.feedback-note a:hover { text-decoration:underline; }
.footer { background: var(--sidebar); border-top:3px solid var(--primary); }
.footer-inner { display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; padding:28px 0; }
.footer span { font-size:var(--text-label); color:var(--sidebar-fg); opacity:0.32; }
.back-link { display:inline-block; color:rgba(255,245,227,0.9); text-decoration:none; margin-top:22px; }
.back-link:hover { text-decoration:underline; }
@media (max-width: 900px) {
  .wrapper { padding: 0 24px; }
  .masthead-grid, .questions, .brief-grid, .finding-columns, .action-row { grid-template-columns:1fr; }
  .title-pane { padding-right:0; border-right:none; }
  .stats-grid { width:auto; border-top:1px solid rgba(255,245,227,0.08); }
  .brief-sidebar { border-right:none; padding-right:0; padding-bottom:0; }
  .brief-copy { padding:24px 0 48px; }
  .evidence-col { padding-right:0; border-right:none; margin-bottom:24px; }
  .direction-col { padding-left:0; }
  .question + .question { padding-left:0; border-left:none; padding-top:0; }
  .questions--two-up .question:nth-child(even) { padding-left:0; border-left:none; }
  .questions--two-up .question:nth-child(n+3) { border-top:none; }
  .yir-awards { grid-template-columns:1fr; }
}
@media (max-width: 480px) {
  .stat-chips { grid-template-columns:1fr; }
  .yir-stats { grid-template-columns:1fr 1fr; }
  .yir-stat .stat-value { font-size:30px; }
}

    /* Issue 02 unresolved layout refinement: use a wider 2-up layout, and let the last item span when the count is odd. */
    .questions.questions--two-up {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .questions.questions--two-up.questions--odd > *:last-child {
      grid-column: 1 / -1;
    }
    @media (max-width: 860px) {
      .questions.questions--two-up {
        grid-template-columns: 1fr;
      }
      .questions.questions--two-up.questions--odd > *:last-child {
        grid-column: auto;
      }
    }
  </style>`);
  html.push("</head>");
  html.push("<body>");
  html.push('<header class="masthead">');
  html.push(HERO_MESH_DIV);
  html.push('<div class="wrapper">');
  html.push('<a class="back-link" href="../">See all Issues</a>');
  html.push('<div class="meta-bar">');
  html.push('<span class="meta-left">Everpure User Research Program</span>');
  html.push(
    `<div class="meta-right"><span class="meta-issue">${escapeHtml(data.issue?.label || issueLabel)}</span><span style="opacity:.2">·</span><span class="meta-date">${escapeHtml(data.issue?.date || issueDate)}</span></div>`
  );
  html.push("</div>");
  html.push('<div class="masthead-grid">');
  html.push('<div class="title-pane">');
  html.push(`<div class="ghost">${escapeHtml(data.issue?.number || issueNumber)}</div>`);
  html.push(`<div class="monthly-tag">${escapeHtml(mastheadLabels().tag)}</div>`);
  html.push('<h1 class="h1">Research<br/>Roundup</h1>');
  html.push(`<div class="cycle-note">${escapeHtml(mastheadLabels().cycle_note)}</div>`);
  html.push("</div>");
  html.push('<div class="stats-grid">');
  const stats = [
    [String(data.surfaced_findings.length), "Research\nFindings"],
    [String(data.comparison_tests.length), "Comparison\nTests"],
    [String(data.unresolved_questions.length), "Open\nQuestions"],
    [String(data.next_actions.length), "Recommended\nActions"],
  ];
  for (const [value, label] of stats) {
    html.push(
      `<div class="stat"><span class="stat-value">${escapeHtml(value)}</span><span class="stat-label">${escapeHtml(label)}</span></div>`
    );
  }
  html.push("</div></div></div></header>");

  html.push('<section class="brief-band"><div class="wrapper brief-grid">');
  html.push(
    '<div class="brief-sidebar"><div class="brief-index">00</div><div class="brief-title">The Roundup</div></div>'
  );
  html.push(
    `<div class="brief-copy">${renderRoundupVideo(data.roundup_video)}${summaryParagraphsHtml(data.executive_summary)}</div>`
  );
  html.push("</div></section>");

  html.push('<section id="research-findings" class="section"><div class="wrapper">');
  html.push(sectionLabel("Research Findings"));
  html.push('<div class="findings">');
  data.surfaced_findings.forEach((item, idx) =>
    html.push(renderFinding(item, idx, idx === data.surfaced_findings.length - 1))
  );
  html.push("</div></div></section>");

  html.push(
    '<section id="meaningful-comparisons" class="section section-dark"><div class="wrapper">'
  );
  html.push(sectionLabel("Meaningful Comparisons"));
  html.push('<div class="findings">');
  data.comparison_tests.forEach((item, idx) =>
    html.push(renderComparison(item, idx, idx === data.comparison_tests.length - 1))
  );
  html.push("</div></div></section>");

  html.push('<section id="unresolved" class="section section-mint"><div class="wrapper">');
  html.push(sectionLabel("What Is Still Unresolved"));
  const unresolvedCount = data.unresolved_questions.length;
  const unresolvedLayoutClass =
    unresolvedCount > 1
      ? ` questions--two-up${unresolvedCount % 2 === 1 ? " questions--odd" : ""}`
      : "";
  html.push(`<div class="questions${unresolvedLayoutClass}">`);
  data.unresolved_questions.forEach((item, idx) => {
    html.push(
      `<div class="question"><span class="question-num">${String(idx + 1).padStart(2, "0")}</span><div><div class="question-head"><div class="question-title">${escapeHtml(item.title)}</div>${item.scope ? `<div class="question-scope">${escapeHtml(item.scope)}</div>` : ""}</div><p>${escapeHtml(item.question)}</p></div></div>`
    );
  });
  html.push("</div></div></section>");

  html.push('<section id="recommended-actions" class="section"><div class="wrapper">');
  html.push(sectionLabel("Recommended Actions"));
  html.push('<div class="actions">');
  data.next_actions.forEach((item, idx) => {
    const topic = actionTopic(item);
    const action = actionText(item);
    html.push(
      `<div class="action-row"><span class="action-index">${String(idx + 1).padStart(2, "0")}</span><div class="action-content">${topic ? `<span class="action-topic">${escapeHtml(topic)}</span>` : ""}<p>${escapeHtml(action)}</p></div></div>`
    );
  });
  html.push("</div>");
  html.push(`<p class="note">${escapeHtml(data.note)}</p>`);
  if (!data.year_in_review) html.push(FEEDBACK_HTML);
  html.push("</div></section>");

  html.push(renderYearInReviewHtml(data.year_in_review));

  html.push('<footer class="footer"><div class="wrapper footer-inner">');
  html.push("<span>Everpure User Research Program</span>");
  html.push(
    `<span>${escapeHtml(mastheadLabels().series)} · ${escapeHtml(data.issue?.label || issueLabel)} · ${escapeHtml(data.issue?.date || issueDate)}</span>`
  );
  html.push("</div></footer>");
  html.push("</body></html>");
  return html.join("");
}

const markdown = renderMarkdown(brief);
const html = renderHtml(brief);
const json = JSON.stringify(brief, null, 2) + "\n";

writeText(path.join(publishRoot, "newsletter", "default.md"), markdown);
writeText(path.join(publishRoot, "newsletter", "default.html"), html);
writeText(path.join(publishRoot, "newsletter", "default.json"), json);
writeText(path.join(publishRoot, "api", "newsletter-default.md"), markdown);
writeText(path.join(publishRoot, "api", "newsletter-default.json"), json);

console.log(
  JSON.stringify(
    {
      generated_at: generatedAt,
      outputs: [
        path.join(publishRoot, "newsletter", "default.md"),
        path.join(publishRoot, "newsletter", "default.html"),
        path.join(publishRoot, "newsletter", "default.json"),
        path.join(publishRoot, "api", "newsletter-default.md"),
        path.join(publishRoot, "api", "newsletter-default.json"),
      ],
    },
    null,
    2
  )
);
