// The private activity page: the story of each visit, one row per browser, then the latest events.

import type { ActivityEvent, EventKind } from "./events.js";
import { VISIT_GAP_MS, type Visit, visitsOf } from "./story.js";

/** The verbose events shown at most, latest first. */
export const VERBOSE_SHOWN = 2000;

/** The height of each table's title bar, which stays in view with the header row below it. */
const BAR_PX = 44;

/** The visits whose stories show at once. Earlier ones open with a tap. */
const VISITS_SHOWN = 20;

/** Pastel backgrounds, one per live session. */
const PASTELS = [
  "#fde2e4",
  "#fff1c9",
  "#dff3d9",
  "#d9ecfb",
  "#e9e0f7",
  "#ffe3cc",
  "#d5f3ee",
  "#f6dcf0",
];

/**
 * The colour (an index into PASTELS) of each of `newestFirst`'s events: one colour per session, a
 * session being one browser's events with no gap longer than VISIT_GAP_MS. A new session takes
 * the colour not in use that was used longest ago.
 */
export function sessionColours(newestFirst: ActivityEvent[]): number[] {
  const colours = new Array<number>(newestFirst.length);
  const current = new Map<string, { colour: number; last: number }>();
  const lastUsed = PASTELS.map(() => -Infinity);
  for (let i = newestFirst.length - 1; i >= 0; i--) {
    const event = newestFirst[i]!;
    const time = Date.parse(event.ts);
    let session = current.get(event.browser);
    if (!session || time - session.last > VISIT_GAP_MS) {
      const busy = new Set(
        [...current.values()].filter((s) => time - s.last <= VISIT_GAP_MS).map((s) => s.colour),
      );
      let colour = -1;
      PASTELS.forEach((_, c) => {
        if (!busy.has(c) && (colour < 0 || lastUsed[c]! < lastUsed[colour]!)) colour = c;
      });
      session = { colour: Math.max(colour, 0), last: time };
      current.set(event.browser, session);
    }
    session.last = time;
    lastUsed[session.colour] = time;
    colours[i] = session.colour;
  }
  return colours;
}

const CSS = `
body{font:14px/1.45 system-ui,sans-serif;margin:24px;color:#1b1f24;background:#fafafa}
h1{font-size:20px;margin:0 0 4px}h2{font-size:16px;margin:0}
p.note{color:#57606a;margin:0 0 6px;max-width:900px}
section{width:fit-content;margin-top:20px}
.bar{position:sticky;top:0;z-index:2;height:${BAR_PX}px;display:flex;align-items:center;justify-content:space-between;gap:24px;background:#fafafa}
a.button,button{font:inherit;text-decoration:none;font-size:13px;padding:4px 12px;border:1px solid #d0d7de;border-radius:6px;background:#fff;white-space:nowrap;cursor:pointer}
a.button:hover{background:#f3f4f6}
table{border-collapse:separate;border-spacing:0;background:#fff;font-size:13px}
th,td{border:solid #d0d7de;border-width:0 1px 1px 0;padding:4px 8px;text-align:left;vertical-align:top}
tr>:first-child{border-left-width:1px}tr:first-child>*{border-top-width:1px}
th{background:#f3f4f6;position:sticky;top:${BAR_PX}px;z-index:1}
tr[id]{scroll-margin-top:${BAR_PX + 32}px}td.n{text-align:right}tr.me td{background:#f6f8fa}${PASTELS.map((c, i) => `tr.s${i} td{background:${c}}`).join("")}
tr.home td{background:#fff}
tr.day-end td{border-bottom:3px double #8c959f}tr.verbose td{color:#57606a}tr.error td{color:#cf222e}.me-tag{color:#8250df}
a{color:inherit}
.visit{max-width:640px;margin:0 0 20px;padding:12px 16px;background:#fff;border:1px solid #d0d7de;border-radius:8px;font-size:15px}
.visit h3{font-size:15px;margin:0}.visit p{margin:0 0 8px;color:#57606a;font-size:13px}
.visit ol{list-style:none;margin:0;padding:0}.visit li{display:flex;gap:12px;padding:2px 0;overflow-wrap:anywhere}
.visit time{flex:none;color:#57606a;font-variant-numeric:tabular-nums}
@media(max-width:700px){body{margin:16px}section{width:auto;overflow-x:auto}.bar,th{position:static}}
`;

/** Added only when events are highlighted. */
const HIGHLIGHT_CSS = `
tr.highlight td{background:#ffe14d;color:#1b1f24;font-weight:600;border-color:#8a6d00}
tr.highlight>:first-child{box-shadow:inset 5px 0 #8a6d00;padding-left:13px}
#highlight{scroll-margin-top:${BAR_PX + 76}px}
`;

function escapeHtml(text: unknown) {
  return String(text ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function when(ts: string) {
  return ts.slice(0, 19).replace("T", " ");
}

function where(event: ActivityEvent) {
  return [event.country, event.region].filter(Boolean).join("-");
}

interface Row {
  browser: string;
  first: string;
  latest: string;
  types: Map<string, number>;
  places: Set<string>;
  phone: boolean;
}

/** One row per browser, latest first. */
function byBrowser(events: ActivityEvent[]): Row[] {
  const rows = new Map<string, Row>();
  for (const e of events) {
    let row = rows.get(e.browser);
    if (!row) {
      row = {
        browser: e.browser,
        first: e.ts,
        latest: e.ts,
        types: new Map(),
        places: new Set(),
        phone: false,
      };
      rows.set(e.browser, row);
    }
    row.latest = e.ts;
    row.types.set(e.type, (row.types.get(e.type) ?? 0) + 1);
    if (where(e)) row.places.add(where(e));
    if (e.phone) row.phone = true;
  }
  return [...rows.values()].sort((a, b) => b.latest.localeCompare(a.latest));
}

/** A browser's cell, linking to its row in the other table. */
function browserCell(browser: string, me: string | undefined, target: "b" | "e") {
  const tag = browser === me ? ' <span class="me-tag">(this browser)</span>' : "";
  const id = escapeHtml(browser);
  return `<td><a href="#${target}-${id}"><code>${id}</code></a>${tag}</td>`;
}

const DAY = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});

function lasting(visit: Visit) {
  const minutes = Math.round((Date.parse(visit.end) - Date.parse(visit.start)) / 60_000);
  if (minutes < 1) return "under a minute";
  return minutes === 1 ? "1 minute" : `${minutes} minutes`;
}

function visitStory(visit: Visit, me: string | undefined) {
  const clock = (ts: string) => ts.slice(11, 19);
  const times = [...new Set([clock(visit.start), clock(visit.end)])].join(" - ");
  const who = [visit.phone ? "Phone" : "Computer", ...visit.places].join(", ");
  const mine = visit.browser === me ? ' <span class="me-tag">(this browser)</span>' : "";
  const day = DAY.format(new Date(visit.start)).replace(",", "");
  return [
    `<article class=visit><h3>${day}, ${times}</h3>`,
    `<p>${escapeHtml(who)}, ${lasting(visit)}${mine}</p><ol>`,
    ...visit.lines.map(
      ({ ts, text }) => `<li><time>${clock(ts)}</time><span>${escapeHtml(text)}</span></li>`,
    ),
    "</ol></article>",
  ].join("");
}

/** What was done on each visit, latest visit first. Those where nothing was done are folded away. */
function story(visits: Visit[], me: string | undefined) {
  const tell = (visit: Visit) => visitStory(visit, me);
  const told = visits.filter(({ idle }) => !idle).map(tell);
  const idle = visits.filter((visit) => visit.idle).map(tell);
  const earlier = told.splice(VISITS_SHOWN);
  const more = earlier.length
    ? `<details><summary>${earlier.length} earlier visits</summary>${earlier.join("")}</details>`
    : "";
  const only = `${idle.length} ${idle.length === 1 ? "visit" : "visits"} that only opened the page`;
  const folded = idle.length
    ? `<details><summary>${only}</summary>${idle.join("")}</details>`
    : "";
  return `<section><div class=bar><h2>What people did</h2></div>${told.join("") || "<p class=note>Nothing yet.</p>"}${more}${folded}</section>`;
}

/** A page error's stack, expanded only when needed. */
function stack(event: ActivityEvent) {
  if (!event.stack) return "";
  return `<details><summary>Error diagnostics</summary><pre style="white-space:pre-wrap;overflow-wrap:anywhere">${escapeHtml(event.stack)}</pre></details>`;
}

/** A table's title bar: its heading, and the button that shows or hides the verbose events. */
function bar(title: string, verbose: boolean) {
  const button = verbose
    ? '<a class=button href="?">Hide verbose events</a>'
    : '<a class=button href="?verbose=1">Show verbose events</a>';
  return `<div class=bar><h2>${title}</h2>${button}</div>`;
}

/** How many events are highlighted. It takes the anchor if there are none to scroll to. */
function highlightNote(shown: ActivityEvent[], highlight: Set<string>) {
  const found = shown.filter((e) => highlight.has(e.id)).length;
  const missing = highlight.size - found;
  const gone = missing ? ` ${missing} more ${missing === 1 ? "is" : "are"} no longer kept.` : "";
  if (found) return `<p class=note>Highlighted: ${found}.${gone}</p>`;
  return "<p class=note id=highlight>The events to highlight are no longer kept.</p>";
}

export interface PageOptions {
  app: string;
  env: string;
  kinds: Record<string, EventKind>;
  home?: string;
  me?: string;
  verbose?: boolean;
  excluded?: boolean;
  recording?: boolean;
  /** The ids of events to highlight, which are shown however old or verbose. */
  highlight?: string[];
}

/** `all` holds the verbose events too, which the tables show only with `verbose`. */
export function renderActivity(all: ActivityEvent[], options: PageOptions): string {
  const { app, env, kinds, home, me, verbose = false, excluded = false } = options;
  const events = verbose ? all : all.filter((e) => e.level !== "verbose");
  /** The columns of the table by browser: the ordinary events, then page errors. */
  const counted = Object.keys(kinds)
    .filter((type) => kinds[type]!.level !== "verbose")
    .sort((a, b) => Number(kinds[a]!.level === "error") - Number(kinds[b]!.level === "error"));
  const highlight = options.highlight && new Set(options.highlight);
  const verboseCount = events.filter((e) => e.level === "verbose").length;
  const title = `${escapeHtml(app)} activity`;
  const out = [
    "<!DOCTYPE html><html lang=en><head><meta charset=utf-8><meta name=robots content=noindex>",
    "<meta name=viewport content='width=device-width,initial-scale=1'>",
    `<title>${title}</title><style>${CSS}${highlight ? HIGHLIGHT_CSS : ""}</style></head><body>`,
    `<h1>${title} (${escapeHtml(env)})</h1>`,
    story(visitsOf(all, kinds), me),
    "<section><h2>Recording</h2>",
    options.recording === false
      ? "<p class=note><strong>No database is set up, so nothing is recorded.</strong></p>"
      : "",
    `<p class=note>${excluded ? "This browser is excluded from activity recording." : "Activity from this browser is being recorded."}</p>`,
    `<form method=post><button name=recording value="${excluded ? "include" : "exclude"}">${excluded ? "Record this browser again" : "Exclude this browser"}</button></form>`,
    "<p class=note>Applies to future activity, on this site only. Existing events stay. " +
      "Remembered for a year, unless you clear cookies. Set it separately in each browser.</p>",
    `<p class=note>${events.length - verboseCount} events in the last 180 days. Times are UTC. ` +
      "A browser is one browser on one device; the one you are reading this in is marked.</p>",
    verbose
      ? `<p class=note>Showing the latest ${verboseCount} verbose events too (at most ${VERBOSE_SHOWN}).</p>`
      : "<p class=note>Verbose events, such as every click and key press, are left out of the tables.</p>",
    "</section>",
    `<section>${bar("By browser", verbose)}<table><tr><th>Browser</th><th>First (UTC)</th><th>Latest (UTC)</th>`,
    counted.map((type) => `<th>${escapeHtml(kinds[type]!.label)}</th>`).join(""),
    verbose ? "<th>Verbose (shown)</th>" : "",
    "<th>Phone</th><th>Where</th></tr>",
  ];
  for (const row of byBrowser(events)) {
    const shown = [...row.types].reduce(
      (total, [type, count]) => (counted.includes(type) ? total : total + count),
      0,
    );
    const classes = [
      row.browser === me ? "me" : "",
      home && [...row.places].join() === home ? "home" : "",
    ]
      .filter(Boolean)
      .join(" ");
    out.push(
      `<tr id="b-${escapeHtml(row.browser)}" class="${classes}">${browserCell(row.browser, me, "e")}`,
      `<td>${when(row.first)}</td><td>${when(row.latest)}</td>`,
      counted.map((type) => `<td class=n>${row.types.get(type) ?? 0}</td>`).join(""),
      verbose ? `<td class=n>${shown}</td>` : "",
      `<td>${row.phone ? "Yes" : "-"}</td><td>${escapeHtml([...row.places].sort().join(", ") || "-")}</td></tr>`,
    );
  }
  const recent = events.slice(verbose ? -(500 + VERBOSE_SHOWN) : -500);
  const shown = new Set(recent);
  const latest = highlight
    ? all.filter((e) => shown.has(e) || highlight.has(e.id)).reverse()
    : recent.reverse();
  out.push(
    `</table></section><section>${bar("Latest events", verbose)}`,
    highlight ? highlightNote(latest, highlight) : "",
    "<table><tr><th>Time (UTC)</th>",
    "<th>Event</th><th>Browser</th><th>Detail</th><th>Phone</th><th>Where</th><th>Version</th></tr>",
  );
  const seen = new Set<string>();
  const colours = sessionColours(latest);
  const newest = highlight && latest.find((e) => highlight.has(e.id));
  latest.forEach((e, i) => {
    const next = latest[i + 1];
    const lastOfDay = next && next.ts.slice(0, 10) !== e.ts.slice(0, 10);
    const classes = [
      `s${colours[i]}`,
      home && where(e) === home ? "home" : "",
      lastOfDay ? "day-end" : "",
      e.level ?? "",
      highlight?.has(e.id) ? "highlight" : "",
    ]
      .filter(Boolean)
      .join(" ");
    const id = seen.has(e.browser) ? "" : ` id="e-${escapeHtml(e.browser)}"`;
    seen.add(e.browser);
    // An event stored by an earlier version of the site may be of a type it no longer has.
    const kind = Object.hasOwn(kinds, e.type) ? kinds[e.type] : undefined;
    out.push(
      `<tr${id} class="${classes}"><td${e === newest ? " id=highlight" : ""}>${when(e.ts)}</td><td>${escapeHtml(kind?.label ?? e.type)}</td>`,
      `${browserCell(e.browser, me, "b")}<td>${escapeHtml(kind?.describe?.(e))}${stack(e)}</td>`,
      `<td>${e.phone ? "Yes" : ""}</td><td>${escapeHtml(where(e))}</td><td>${escapeHtml(e.version)}</td></tr>`,
    );
  });
  out.push("</table></section></body></html>");
  return out.join("");
}
