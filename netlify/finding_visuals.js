"use strict";

// Abstract visuals for the default brief's findings (content `topics.<key>.visual`). Each is two
// inline SVG panels: a schematic of what was tested (placeholder bars for page copy, the tested
// element in Pure Orange, real labels only where the test named them) and a small chart of the
// headline result. Brand rules from the Everpure data-viz guidance: palette hex values only,
// Pure Orange for the one thing the visual is about and #ADA69B for comparison, bars from zero on
// one 0–100% scale across every finding, values labelled on the marks, no shadows or gradients.
// An unknown `kind` draws no schematic; a visual with neither schematic nor chart renders nothing.

const C = {
  orange: "#FF7023",
  ash: "#2D2A27",
  stone: "#D0C8BA",
  mute: "#ADA69B",
  cloud: "#FFF5E3",
};
const FONT = "'Familjen Grotesk', 'Inter', Arial, Helvetica, sans-serif";
const SW = 300; // schematic viewBox width
const SH = 200;
const CW = 320; // chart viewBox width
const CH = 200;

function esc(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const str = (v) => (typeof v === "string" ? v.trim() : "");

function text(x, y, value, { size = 11, weight = 400, fill = C.ash, anchor = "start" } = {}) {
  return `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}">${esc(value)}</text>`;
}

function rect(x, y, w, h, { fill = "none", stroke = "none", sw = 1.5, rx = 2 } = {}) {
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"/>`;
}

// A placeholder line of page copy.
const bar = (x, y, w, fill = C.stone, h = 5) => rect(x, y, w, h, { fill, rx: 2.5 });

// The screen every schematic sits in.
const frame = () => rect(1, 1, SW - 2, SH - 2, { stroke: C.stone, rx: 8 });

// ---- Schematics ---------------------------------------------------------------------------

// A site menu: a nav bar whose first tab is the tested one, opened onto link rows with orange
// titles. Params: tabs [first, ..., last] (first and last drawn as text), target (one link label).
function navMenu(v) {
  const tabs = (Array.isArray(v.tabs) ? v.tabs : []).map(str).filter(Boolean);
  const first = tabs[0] || "Menu";
  const last = tabs.length > 1 ? tabs[tabs.length - 1] : "";
  const parts = [
    frame(),
    `<line x1="1" y1="40" x2="${SW - 1}" y2="40" stroke="${C.stone}" stroke-width="1.5"/>`,
  ];
  parts.push(text(16, 26, first, { size: 11, weight: 700 }));
  parts.push(rect(16, 32, Math.min(150, first.length * 6.1), 3, { fill: C.orange, rx: 1.5 }));
  parts.push(bar(166, 21, 28));
  if (last) parts.push(text(SW - 14, 26, last, { size: 9, fill: C.ash, anchor: "end" }));
  parts.push(rect(16, 52, 190, 134, { stroke: C.stone, rx: 6 }));
  const target = str(v.target);
  [0, 1, 2, 3].forEach((i) => {
    const y = 66 + i * 30;
    if (target && i === 1) {
      parts.push(rect(26, y - 4, 3, 22, { fill: C.orange, rx: 1.5 }));
      parts.push(text(36, y + 6, target, { size: 10, weight: 700, fill: C.orange }));
      parts.push(bar(36, y + 12, 120));
    } else {
      parts.push(bar(36, y, 64, C.orange, 6), bar(36, y + 12, 130 - i * 12));
    }
  });
  return parts.join("");
}

// A menu panel in columns whose links carry a description line (the description is what was
// tested, so it is the orange part). Params: columns [header, header].
function megaMenu(v) {
  const cols = (Array.isArray(v.columns) ? v.columns : []).map(str).filter(Boolean).slice(0, 2);
  const parts = [frame()];
  (cols.length ? cols : ["", ""]).forEach((head, c) => {
    const x = 18 + c * 142;
    if (head) parts.push(text(x, 28, head.toUpperCase(), { size: 9, weight: 700 }));
    else parts.push(bar(x, 22, 60, C.ash));
    [0, 1, 2, 3].forEach((i) => {
      const y = 46 + i * 37;
      parts.push(bar(x, y, 70 - ((i + c) % 2) * 14, C.ash, 6));
      parts.push(bar(x, y + 12, 118, C.orange, 4), bar(x, y + 20, 84 - i * 6, C.orange, 4));
    });
  });
  parts.push(`<line x1="150" y1="18" x2="150" y2="182" stroke="${C.stone}" stroke-width="1.5"/>`);
  return parts.join("");
}

// An email: a named masthead, a short reading-time line, and a numbered contents list (the
// tested part), then a story and a big button. Params: name, note, items (count, 2–5).
function email(v) {
  const name = str(v.name) || "Newsletter";
  const n = Math.min(5, Math.max(2, Number(v.items) || 4));
  const parts = [
    frame(),
    rect(1, 1, SW - 2, 44, { fill: C.ash, rx: 8 }),
    rect(1, 30, SW - 2, 15, { fill: C.ash, rx: 0 }),
  ];
  parts.push(text(18, 28, name, { size: 15, weight: 700, fill: C.cloud }));
  if (str(v.note))
    parts.push(text(SW - 16, 28, str(v.note), { size: 9, fill: C.cloud, anchor: "end" }));
  for (let i = 0; i < n; i++) {
    const y = 62 + i * 19;
    parts.push(text(20, y + 5, String(i + 1), { size: 11, weight: 700, fill: C.orange }));
    parts.push(bar(36, y, 150 - (i % 2) * 40, C.orange, 5));
  }
  const y0 = 62 + n * 19 + 6;
  parts.push(bar(20, y0, 240), bar(20, y0 + 11, 200));
  parts.push(rect(20, Math.min(SH - 28, y0 + 24), 92, 18, { stroke: C.mute, rx: 4 }));
  return parts.join("");
}

// A page with two candidate button labels (the tested labels). Params: buttons [label, label].
function buttons(v) {
  const labels = (Array.isArray(v.buttons) ? v.buttons : []).map(str).filter(Boolean).slice(0, 2);
  const parts = [frame(), bar(20, 28, 150, C.ash, 8), bar(20, 46, 200), bar(20, 58, 170)];
  labels.forEach((label, i) => {
    const y = 90 + i * 50;
    const w = Math.max(110, label.length * 7.4 + 28);
    parts.push(
      rect(20, y, w, 32, i === 0 ? { fill: C.orange, rx: 6 } : { stroke: C.orange, rx: 6 })
    );
    parts.push(
      text(20 + w / 2, y + 20, label, { size: 12, weight: 700, fill: C.ash, anchor: "middle" })
    );
  });
  return parts.join("");
}

// A customer quote card: the quote's words (orange, what built trust) and a small photo (muted).
function quoteCard() {
  return [
    frame(),
    text(22, 62, "\u201c", { size: 54, weight: 700, fill: C.orange }),
    bar(56, 44, 210, C.orange, 7),
    bar(56, 60, 196, C.orange, 7),
    bar(56, 76, 150, C.orange, 7),
    `<circle cx="72" cy="140" r="22" fill="none" stroke="${C.mute}" stroke-width="1.5"/>`,
    bar(104, 132, 96, C.ash, 6),
    bar(104, 144, 120),
  ].join("");
}

// A release log: a filter rail (the first filter is the way in people chose), a small search box,
// and dated entries. Params: filters [label, ...] (up to 3).
function releaseLog(v) {
  const filters = (Array.isArray(v.filters) ? v.filters : []).map(str).filter(Boolean).slice(0, 3);
  const parts = [
    frame(),
    `<line x1="96" y1="1" x2="96" y2="${SH - 1}" stroke="${C.stone}" stroke-width="1.5"/>`,
  ];
  filters.forEach((f, i) => {
    const y = 18 + i * 34;
    parts.push(
      rect(12, y, 72, 24, i === 0 ? { fill: C.orange, rx: 12 } : { stroke: C.stone, rx: 12 })
    );
    parts.push(text(48, y + 16, f, { size: 10, weight: i === 0 ? 700 : 500, anchor: "middle" }));
  });
  parts.push(rect(206, 14, 80, 18, { stroke: C.mute, rx: 9 }));
  parts.push(`<circle cx="218" cy="23" r="4" fill="none" stroke="${C.mute}" stroke-width="1.5"/>`);
  [0, 1, 2, 3].forEach((i) => {
    const y = 50 + i * 36;
    parts.push(
      rect(110, y, 44, 14, { fill: C.stone, rx: 7 }),
      bar(162, y + 4, 110 - (i % 2) * 30, C.ash, 6),
      bar(110, y + 20, 150)
    );
  });
  return parts.join("");
}

const SCHEMATICS = {
  "nav-menu": navMenu,
  "mega-menu": megaMenu,
  email,
  buttons,
  "quote-card": quoteCard,
  "release-log": releaseLog,
};

// ---- Charts -------------------------------------------------------------------------------

function parseBar(raw) {
  const label = str(raw && raw.label);
  const range = Array.isArray(raw && raw.range) ? raw.range.map(Number) : null;
  const value = range ? range[0] : Number(raw && raw.value);
  if (!label || !Number.isFinite(value) || value < 0 || value > 100) return null;
  if (range && !(range.length === 2 && range[1] >= range[0] && range[1] <= 100)) return null;
  return { label, value, high: range ? range[1] : value, focus: !!(raw && raw.focus) };
}

// Horizontal bars on a 0–100% scale: label above, value at the bar end, focus bars Pure Orange,
// the rest #ADA69B. A range draws the bar to its low end and a thin whisker to its high end.
const BAR_TOP = 30;
const BAR_PITCH = 50;
const barChartHeight = (n) => BAR_TOP + n * BAR_PITCH;

function barChart(title, rows) {
  const parts = [text(0, 17, title, { size: 14, weight: 600 })];
  const track = 232;
  rows.forEach((r, i) => {
    const y = BAR_TOP + i * BAR_PITCH;
    const fill = r.focus ? C.orange : C.mute;
    const w = (r.value / 100) * track;
    const hi = (r.high / 100) * track;
    parts.push(text(0, y + 13, r.label, { size: 13, weight: 500 }));
    if (w > 0) parts.push(rect(0, y + 20, w, 18, { fill, rx: 2 }));
    if (hi > w) {
      parts.push(
        `<line x1="${w}" y1="${y + 29}" x2="${hi}" y2="${y + 29}" stroke="${fill}" stroke-width="2"/>`
      );
      parts.push(
        `<line x1="${hi}" y1="${y + 21}" x2="${hi}" y2="${y + 37}" stroke="${fill}" stroke-width="2"/>`
      );
    }
    const value = r.high > r.value ? `${r.value}\u2013${r.high}%` : `${r.value}%`;
    parts.push(text(Math.max(hi, w) + 8, y + 34, value, { size: 13, weight: 600 }));
  });
  return parts.join("");
}

// Stat callouts for "what this label made people expect": an icon, the share, and a line.
function callouts(rows) {
  const icon = (kind, x, y) => {
    if (kind === "play") {
      return `<circle cx="${x + 18}" cy="${y + 18}" r="17" fill="none" stroke="${C.orange}" stroke-width="2"/><path d="M${x + 13} ${y + 10} L${x + 27} ${y + 18} L${x + 13} ${y + 26} Z" fill="${C.orange}"/>`;
    }
    if (kind === "install") {
      return `<rect x="${x + 2}" y="${y + 2}" width="32" height="32" rx="6" fill="none" stroke="${C.orange}" stroke-width="2"/><path d="M${x + 18} ${y + 9} L${x + 18} ${y + 24} M${x + 11} ${y + 18} L${x + 18} ${y + 25} L${x + 25} ${y + 18}" fill="none" stroke="${C.orange}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>`;
    }
    return "";
  };
  return rows
    .map((r, i) => {
      const y = 8 + i * 96;
      return [
        icon(r.icon, 0, y),
        text(50, y + 28, r.value, { size: 30, weight: 700 }),
        text(50, y + 49, r.label, { size: 13, weight: 500 }),
        r.from ? text(50, y + 66, `from \u201c${r.from}\u201d`, { size: 12 }) : "",
      ].join("");
    })
    .join("");
}

// ---- Public -------------------------------------------------------------------------------

function svg(width, height, body, label) {
  return `<svg class="fv-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(label)}" font-family="${FONT}" xmlns="http://www.w3.org/2000/svg"><title>${esc(label)}</title>${body}</svg>`;
}

function renderFindingVisual(raw) {
  if (!raw || typeof raw !== "object") return "";
  const kind = str(raw.kind);
  const schematic = SCHEMATICS[kind] ? SCHEMATICS[kind](raw) : "";
  const rows = (Array.isArray(raw.bars) ? raw.bars : []).map(parseBar).filter(Boolean).slice(0, 4);
  const calls = (Array.isArray(raw.callouts) ? raw.callouts : [])
    .map((c) => ({
      icon: str(c && c.icon),
      value: str(c && c.value),
      label: str(c && c.label),
      from: str(c && c.from),
    }))
    .filter((c) => c.value && c.label)
    .slice(0, 2);
  const chartTitle = str(raw.chart_title);
  const chart = rows.length ? barChart(chartTitle, rows) : calls.length ? callouts(calls) : "";
  if (!schematic && !chart) return "";
  const alt = str(raw.alt) || chartTitle || "Visual summary of the test";
  const caption = str(raw.caption);
  return [
    '<figure class="finding-visual">',
    '<div class="fv-panels">',
    schematic
      ? `<div class="fv-schematic">${svg(SW, SH, schematic, str(raw.schematic_alt) || "Schematic of what was tested")}</div>`
      : "",
    chart
      ? `<div class="fv-chart">${svg(CW, rows.length ? barChartHeight(rows.length) : CH, chart, alt)}</div>`
      : "",
    "</div>",
    caption ? `<figcaption>${esc(caption)}</figcaption>` : "",
    "</figure>",
  ].join("");
}

const FINDING_VISUAL_CSS = `.finding-visual { margin:4px 0 40px; }
.fv-panels { display:grid; grid-template-columns: 300fr 320fr; gap:32px; align-items:center; }
.fv-svg { display:block; width:100%; height:auto; overflow:visible; }
.finding-visual figcaption { margin-top:14px; font-size:12px; line-height:1.55; color:${C.ash}; }
@media (max-width: 640px) { .fv-panels { grid-template-columns:1fr; gap:20px; } }`;

module.exports = { renderFindingVisual, FINDING_VISUAL_CSS, PALETTE: C };
