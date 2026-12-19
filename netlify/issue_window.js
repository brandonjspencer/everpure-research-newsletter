"use strict";

// Optional per-issue research window. An issue normally covers the 30 days up to the latest
// research week; netlify/content/issue_window.json can widen that for one issue (e.g. the
// 2026-12 year-end wrap-up covers 2026-10-17 .. 2026-12-16). The file applies from `since` until
// the next month's research arrives (a latest week past the issue month), so a record logged after
// `until` but before the freeze doesn't knock the issue back to 30 days, and the next cycle's build
// falls back to the 30-day window on its own. Data selection is always bounded by [since, until].
// ISSUE_WINDOW_FILE overrides the path (tests).

const fs = require("fs");
const path = require("path");

const DEFAULT_FILE = path.join(__dirname, "content", "issue_window.json");
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function daysBetweenInclusive(since, until) {
  const ms = Date.parse(until + "T00:00:00Z") - Date.parse(since + "T00:00:00Z");
  return Math.round(ms / 86400000) + 1;
}

function shortDate(iso) {
  const [, m, d] = iso.split("-").map(Number);
  return `${MONTHS[m - 1]} ${d}`;
}

// "Oct 17 – Dec 16" (adds the year to both ends when the range spans two years)
function rangeLabel(since, until) {
  if (since.slice(0, 4) !== until.slice(0, 4)) {
    return `${shortDate(since)}, ${since.slice(0, 4)} – ${shortDate(until)}, ${until.slice(0, 4)}`;
  }
  return `${shortDate(since)} – ${shortDate(until)}`;
}

// The active window for a build whose latest research week is `latestWeekDate`, or null to
// keep the default 30-day behaviour (no file, an invalid file, a latest week before `since`, or one
// in a later month than the issue).
function loadIssueWindow(latestWeekDate, file) {
  const p = file || process.env.ISSUE_WINDOW_FILE || DEFAULT_FILE;
  let cfg;
  try {
    cfg = JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    return null;
  }
  const since = cfg && String(cfg.since || "");
  const until = cfg && String(cfg.until || "");
  if (!DATE_RE.test(since) || !DATE_RE.test(until) || since > until) return null;
  const issueMonth = /^\d{4}-\d{2}$/.test(String(cfg.issue_month || ""))
    ? cfg.issue_month
    : until.slice(0, 7);
  const lastMonth = until.slice(0, 7) > issueMonth ? until.slice(0, 7) : issueMonth;
  const latest = String(latestWeekDate || "").slice(0, 10);
  if (!DATE_RE.test(latest) || latest < since || latest.slice(0, 7) > lastMonth) return null;
  const days = daysBetweenInclusive(since, until);
  return {
    issue_month: issueMonth,
    since,
    until,
    days,
    label: `${days}d`,
    range_label: rangeLabel(since, until),
  };
}

function inWindow(weekDate, win) {
  const d = String(weekDate || "").slice(0, 10);
  return !!win && d >= win.since && d <= win.until;
}

module.exports = { loadIssueWindow, inWindow, rangeLabel, daysBetweenInclusive };
