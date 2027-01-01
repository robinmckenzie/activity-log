// The events every site has. A site adds its own, with their validation and labels.

import { diagnosticText, line, MAX_STACK } from "./text.js";

/** What an event says, apart from who and where. */
export type Detail = Record<string, unknown>;

export interface ActivityEvent extends Detail {
  id: string;
  /** ISO time, UTC. */
  ts: string;
  type: string;
  /** Absent on ordinary events. */
  level?: "verbose" | "error";
  /** The first 12 characters of the page's browser id, or "none". */
  browser: string;
  phone?: true;
  country?: string;
  region?: string;
  /** Page errors only: the browser's user agent. */
  agent?: string;
  version?: string;
}

export interface EventKind {
  /** The event's name on the activity page. */
  label: string;
  level?: "verbose" | "error";
  /**
   * The detail to keep from what the page sent, or undefined to refuse the event. Keep only known,
   * checked fields. Without it, nothing but the event itself is kept.
   */
  parse?: (body: Record<string, unknown>) => Detail | undefined;
  /** The event's detail as one line on the activity page. */
  describe?: (event: ActivityEvent) => string;
  /**
   * Successive events of this type as one sentence of the visit's story, or undefined to leave them
   * out. Without it, an ordinary event is told by its label and detail, and a verbose one left out.
   */
  story?: (run: ActivityEvent[]) => string | undefined;
}

export const BUILT_IN: Record<string, EventKind> = {
  page_view: { label: "Page view", story: () => undefined },
  page_error: {
    label: "Page error",
    level: "error",
    parse: (b) => {
      const message = diagnosticText(b.message, 200);
      if (!message) return undefined;
      return {
        message,
        source: diagnosticText(b.source, 160),
        stack: diagnosticText(b.stack, MAX_STACK, true),
      };
    },
    describe: (e) =>
      `${e.message}${e.source ? ` (${e.source})` : ""}${e.agent ? `; user agent: ${e.agent}` : ""}`,
    story: (run) => `Met an error: ${[...new Set(run.map((e) => e.message))].join("; ")}`,
  },
  click: {
    label: "Click",
    level: "verbose",
    parse: (b) => {
      const target = line(b.target, 80);
      return target ? { target } : undefined;
    },
    describe: (e) => String(e.target ?? ""),
  },
  key_press: {
    label: "Key press",
    level: "verbose",
    parse: (b) => {
      const key = line(b.key, 24);
      return key ? { key, target: line(b.target, 80) } : undefined;
    },
    describe: (e) => `${e.key}${e.target ? ` in ${e.target}` : ""}`,
  },
  typed: {
    label: "Typed",
    level: "verbose",
    parse: (b) => {
      const tried = (Array.isArray(b.tried) ? b.tried : [])
        .slice(0, 3)
        .flatMap((text) => line(text, 100) ?? []);
      const text = line(b.text, 100);
      if (!text && !tried.length) return undefined;
      return { target: line(b.target, 80), text, tried: tried.length ? tried : undefined };
    },
    describe: (e) =>
      `"${e.text ?? ""}"${e.target ? ` in ${e.target}` : ""}${Array.isArray(e.tried) ? `, after "${e.tried.join('", "')}"` : ""}`,
  },
  scrolled: {
    label: "Scrolled",
    level: "verbose",
    parse: (b) => {
      const panel = line(b.panel, 40);
      const percent = b.percent;
      const ok =
        panel && Number.isInteger(percent) && (percent as number) >= 0 && (percent as number) <= 100;
      return ok ? { panel, percent } : undefined;
    },
    describe: (e) => `${e.panel}, ${e.percent}% down`,
  },
  tab_hidden: { label: "Tab hidden", level: "verbose" },
  tab_shown: { label: "Tab shown", level: "verbose" },
};
