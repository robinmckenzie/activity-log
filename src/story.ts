// The story of each visit: what the person did, in a few short lines. Typing is joined into what was
// typed, and repeats into one line. Scrolls, clicks and the like are left to the table of events.

import type { ActivityEvent, EventKind } from "./events.js";

/** A browser's visit ends when it has been quiet for this long. */
export const VISIT_GAP_MS = 30 * 60 * 1000;

/** Typing belongs to the next step within this long, such as saving the form it was typed in. */
const STEP_MS = 5 * 60 * 1000;

/** Typing is sent after the step it belongs to, so the nearest step this close may be before it. */
const NEAR_MS = 3000;

export interface Line {
  ts: string;
  text: string;
}

export interface Visit {
  browser: string;
  start: string;
  end: string;
  phone: boolean;
  places: string[];
  /** Only opened the page, as Vercel does to picture each deployment. */
  idle: boolean;
  lines: Line[];
}

/** What only a person's hand sends. */
const INPUT = new Set(["click", "key_press", "typed", "scrolled"]);

type Kinds = Record<string, EventKind>;
type Step = { type: string; run: ActivityEvent[]; notes: string[] };

const time = (event: ActivityEvent) => Date.parse(event.ts);
const quoted = (text: unknown) => (/^[\d.,]+$/.test(String(text)) ? String(text) : `"${text}"`);
const triedIn = (event: ActivityEvent) => (Array.isArray(event.tried) ? event.tried : []);

/** One browser's events as visits, each a list of its events, oldest first. */
function split(events: ActivityEvent[]): ActivityEvent[][] {
  const visits: ActivityEvent[][] = [];
  const open = new Map<string, ActivityEvent[]>();
  for (const event of [...events].sort((a, b) => a.ts.localeCompare(b.ts))) {
    const visit = open.get(event.browser);
    if (visit && time(event) - time(visit.at(-1)!) <= VISIT_GAP_MS) visit.push(event);
    else {
      const next = [event];
      visits.push(next);
      open.set(event.browser, next);
    }
  }
  return visits;
}

/** Successive events of one type in a sentence, or undefined if the story leaves them out. */
function sentence(run: ActivityEvent[], kinds: Kinds): string | undefined {
  const last = run.at(-1)!;
  // An event stored by an earlier version of the site may be of a type it no longer has.
  const kind = Object.hasOwn(kinds, last.type) ? kinds[last.type]! : undefined;
  if (kind?.story) return kind.story(run);
  if (!kind || kind.level === "verbose") return undefined;
  const detail = kind.describe?.(last);
  const times = run.length > 1 ? ` (${run.length} times)` : "";
  return `${kind.label}${detail ? `: ${detail}` : ""}${times}`;
}

/** What was typed but led to no step, such as a form that was closed. */
function unused(event: ActivityEvent): string | undefined {
  const field = String(event.target ?? "a box").replace(/^\w+: /, "");
  const tried = triedIn(event).map(quoted).join(", then ");
  if (!event.text) return tried && `Typed ${tried} in ${field}, then cleared it`;
  return `Typed ${quoted(event.text)} in ${field}${tried && `, after ${tried}`}`;
}

/** The step that typing led to: the nearest, if one is very close, or else the next. */
function stepFor(typed: ActivityEvent, done: ActivityEvent[]): ActivityEvent | undefined {
  const gap = (event: ActivityEvent) => time(event) - time(typed);
  const [nearest] = [...done].sort((a, b) => Math.abs(gap(a)) - Math.abs(gap(b)));
  if (nearest && Math.abs(gap(nearest)) <= NEAR_MS) return nearest;
  return done.find((event) => gap(event) >= 0 && gap(event) <= STEP_MS);
}

/** What the story tells, apart from typing: successive events of one type make one step. */
function stepsIn(events: ActivityEvent[], kinds: Kinds): Step[] {
  const steps: Step[] = [];
  for (const event of events) {
    if (sentence([event], kinds) === undefined) continue;
    let step = steps.at(-1);
    if (step?.type !== event.type) {
      step = { type: event.type, run: [], notes: [] };
      steps.push(step);
    }
    step.run.push(event);
  }
  return steps;
}

function tell(events: ActivityEvent[], kinds: Kinds): Line[] {
  const steps = stepsIn(events, kinds);
  const stepOf = new Map(steps.flatMap((step) => step.run.map((event) => [event, step] as const)));
  const lines: Line[] = [];
  const done = [...stepOf.keys()].filter((event) => event.level !== "error");
  for (const event of events.filter(({ type }) => type === "typed")) {
    const next = stepFor(event, done);
    const tried = triedIn(event).map(quoted).join(", then ");
    if (next) {
      const final = event.text ? quoted(event.text) : "nothing";
      if (tried) stepOf.get(next)!.notes.push(`typed ${tried}, corrected to ${final}`);
    } else {
      const text = unused(event);
      if (text) lines.push({ ts: event.ts, text });
    }
  }
  for (const { run, notes } of steps) {
    const note = notes.length ? ` (${notes.join("; ")})` : "";
    lines.push({ ts: run[0]!.ts, text: sentence(run, kinds) + note });
  }
  return lines.sort((a, b) => a.ts.localeCompare(b.ts));
}

export interface StepTaken extends Line {
  /** The ids of the events it tells. */
  ids: string[];
}

/**
 * The newest steps of the visit a browser is on, oldest first. None if it has been quiet for longer
 * than a visit's gap. Verbose events only show that the visit went on.
 */
export function stepsOfVisit(
  events: ActivityEvent[],
  kinds: Kinds,
  browser: string,
  most: number,
  now = Date.now(),
): StepTaken[] {
  const visit = split(events.filter((event) => event.browser === browser)).at(-1);
  if (!visit || now - time(visit.at(-1)!) > VISIT_GAP_MS) return [];
  const ordinary = visit.filter(({ level }) => level !== "verbose");
  return stepsIn(ordinary, kinds)
    .slice(-most)
    .map(({ run }) => ({
      ts: run[0]!.ts,
      text: sentence(run, kinds)!,
      ids: run.map(({ id }) => id),
    }));
}

/** Every visit with its story, latest first. */
export function visitsOf(events: ActivityEvent[], kinds: Kinds, now = Date.now()): Visit[] {
  const visits = split(events).map((visit) => {
    const end = visit.at(-1)!;
    const lines = tell(visit, kinds);
    const idle = !lines.length && !visit.some(({ type }) => INPUT.has(type));
    if (!lines.length) {
      const taps = visit.filter(({ type }) => type === "click").length;
      const count = taps ? `: ${taps} ${taps === 1 ? "tap" : "taps"}` : "";
      lines.push({ ts: visit[0]!.ts, text: `Looked around${count}` });
    }
    if (now - time(end) > VISIT_GAP_MS) lines.push({ ts: end.ts, text: "Left" });
    const places = visit.map(({ country, region }) => [country, region].filter(Boolean).join("-"));
    return {
      browser: end.browser,
      start: visit[0]!.ts,
      end: end.ts,
      phone: visit.some(({ phone }) => phone),
      places: [...new Set(places.filter(Boolean))],
      idle,
      lines,
    };
  });
  return visits.sort((a, b) => b.end.localeCompare(a.end));
}
