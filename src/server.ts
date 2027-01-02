// The server side of the activity log: what the page reports, and the private page that shows it.
//
// Events: one JSON object each in a sorted set ordered by time, one set for each environment
// (production, preview, development), so that reviews and local runs do not mix with real use.
// Verbose events (every click and key press, and the like) have a second set beside it. Each write
// drops events older than 180 days. Kept: the event and what it says, an anonymous browser id (a
// random value the page keeps in a cookie), country and region from Vercel, whether the browser is
// a phone, and a version. No IP addresses are kept; user agents are kept only with page errors.
// Without the database nothing is recorded, and a failure is logged and ignored.

import { randomBytes, timingSafeEqual } from "node:crypto";
import { Redis } from "@upstash/redis";
import { type ActivityEvent, BUILT_IN, type Detail, type EventKind } from "./events.js";
import { renderActivity, VERBOSE_SHOWN } from "./page.js";
import { type StepTaken, stepsOfVisit } from "./story.js";
import { line } from "./text.js";

export type { ActivityEvent, Detail, EventKind } from "./events.js";
export type { StepTaken } from "./story.js";
export { line } from "./text.js";

export const RETENTION_MS = 180 * 24 * 60 * 60 * 1000;
/** The cookie the page keeps its browser id in. */
export const BROWSER_COOKIE = "activity_browser";
/** Set only from the private activity page, for that host and browser. */
export const EXCLUDE_COOKIE = "activity_excluded";

const BROWSER_ID = /^[A-Za-z0-9_-]{16,40}$/;
const EVENT_ID = /^\d{8}T\d{9}Z-[0-9a-f]{8}$/;
const VERSION = /^[\w.-]{1,20}$/;
const MAX_BODY = 2000;
/** A batch of 100 events of about 150 characters each, with room to spare. */
const MAX_BATCH_BODY = 32_000;
const MAX_BATCH = 100;
/** How long ago, at most, an event in a batch may have happened. */
const MAX_AGO_MS = 10 * 60 * 1000;

// Send only the origin, never the private path. no-referrer makes native form POSTs use
// Origin: null, which fails the same-origin check.
const PRIVATE = {
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex, nofollow",
  "Referrer-Policy": "strict-origin",
};

export interface ActivityConfig {
  /** The site's name, as the activity page shows it. */
  app: string;
  /** Starts every key written, so that sites can share a database. */
  prefix: string;
  /** The site's own events. One named as a built-in event replaces it. */
  events?: Record<string, EventKind>;
  /** A "country-region", such as "GB-ENG", whose rows get a white background. */
  home?: string;
  /** The database, or null for none. By default, from KV_REST_API_URL and KV_REST_API_TOKEN. */
  store?: () => Redis | null;
}

interface Parsed {
  type: string;
  detail: Detail;
  /** Milliseconds before it was sent that the event happened. */
  ago: number;
}

let redis: Redis | null | undefined;

function environmentStore(): Redis | null {
  if (redis === undefined) {
    const url = process.env.KV_REST_API_URL;
    const token = process.env.KV_REST_API_TOKEN;
    redis = url && token ? new Redis({ url, token }) : null;
  }
  return redis;
}

export function createActivityLog(config: ActivityConfig) {
  const kinds: Record<string, EventKind> = { ...BUILT_IN, ...config.events };
  const store = config.store ?? environmentStore;
  const environment = () => process.env.VERCEL_ENV || "development";
  const eventsKey = () => `${config.prefix}:activity:${environment()}:events`;
  const verboseKey = () => `${config.prefix}:activity:${environment()}:verbose`;

  /** The event a body asks for, or undefined if it is not one the page may send. */
  function parse(body: unknown): Parsed | undefined {
    if (!body || typeof body !== "object") return undefined;
    const b = body as Record<string, unknown>;
    const type = b.type;
    if (typeof type !== "string" || !Object.hasOwn(kinds, type)) return undefined;
    const kind = kinds[type]!;
    const detail = kind.parse ? kind.parse(b) : {};
    if (!detail) return undefined;
    if (typeof b.version === "string" && VERSION.test(b.version)) detail.version = b.version;
    const ago = typeof b.ago === "number" && b.ago > 0 ? Math.min(b.ago, MAX_AGO_MS) : 0;
    return { type, detail, ago };
  }

  function parseBody(text: string): Parsed[] {
    let body: unknown;
    try {
      body = text.length <= MAX_BATCH_BODY ? JSON.parse(text) : undefined;
    } catch {
      return [];
    }
    const b = body as { type?: unknown; events?: unknown; version?: unknown } | undefined;
    if (b?.type !== "batch") {
      const event = text.length <= MAX_BODY ? parse(body) : undefined;
      return event ? [{ ...event, ago: 0 }] : [];
    }
    if (!Array.isArray(b.events)) return [];
    return b.events.slice(0, MAX_BATCH).flatMap((e: unknown) => {
      const event = parse({ ...(e as object), version: b.version });
      return event && event.type !== "page_view" ? [event] : [];
    });
  }

  function buildEvent(request: Request, { type, detail }: Parsed, now: Date): ActivityEvent {
    const h = request.headers;
    const stamp = now.toISOString();
    const level = kinds[type]?.level;
    const event = {
      version: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7),
      ...detail,
      id: `${stamp.replace(/[-:.]/g, "")}-${randomBytes(4).toString("hex")}`,
      ts: stamp,
      type,
      level,
      browser: browserOf(h),
      phone: /Mobi|iPhone|Android/i.test(h.get("user-agent") ?? "") ? true : undefined,
      country: header(h, "x-vercel-ip-country"),
      region: header(h, "x-vercel-ip-country-region"),
      agent: level === "error" ? line(h.get("user-agent"), 300) : undefined,
    };
    return Object.fromEntries(
      Object.entries(event).filter(([, v]) => v !== undefined && v !== ""),
    ) as ActivityEvent;
  }

  /**
   * Saves events: verbose ones in their own set, the rest together. One command per set written,
   * and one to drop its old events, so a batch costs no more than a single event. Never throws.
   */
  async function record(request: Request, list: Parsed[]) {
    if (excluded(request.headers) || list.length === 0) return;
    try {
      const db = store();
      if (!db) return;
      const now = Date.now();
      const sets = new Map<string, { score: number; member: string }[]>();
      for (const parsed of list) {
        const event = buildEvent(request, parsed, new Date(now - parsed.ago));
        const key = event.level === "verbose" ? verboseKey() : eventsKey();
        if (!sets.has(key)) sets.set(key, []);
        sets.get(key)!.push({ score: Date.parse(event.ts), member: JSON.stringify(event) });
      }
      const pipeline = db.pipeline();
      for (const [key, [first, ...rest]] of sets) {
        pipeline.zadd(key, first!, ...rest);
        pipeline.zremrangebyscore(key, 0, now - RETENTION_MS);
      }
      await pipeline.exec();
    } catch (error) {
      console.error(`Could not record ${list.map((e) => e.type).join(", ")}`, error);
    }
  }

  /** The events of the last 180 days, oldest first; with `verbose`, the latest verbose ones too. */
  async function readEvents(verbose = false, now = new Date()): Promise<ActivityEvent[]> {
    const db = store();
    if (!db) return [];
    const from = now.getTime() - RETENTION_MS;
    const rows = await db.zrange<unknown[]>(eventsKey(), from, "+inf", { byScore: true });
    if (verbose) {
      const latest = await db.zrange<unknown[]>(verboseKey(), "+inf", from, {
        byScore: true,
        rev: true,
        offset: 0,
        count: VERBOSE_SHOWN,
      });
      rows.push(...latest);
    }
    const events = rows.flatMap((row) => {
      try {
        return [(typeof row === "string" ? JSON.parse(row) : row) as ActivityEvent];
      } catch {
        return [];
      }
    });
    return verbose ? events.sort((a, b) => a.ts.localeCompare(b.ts)) : events;
  }

  /**
   * What the browser that sent this request did earlier in its visit: the newest `most` steps,
   * oldest first. None if it cannot be told from others, as when it blocks cookies.
   */
  async function recentSteps(request: Request, most: number): Promise<StepTaken[]> {
    const browser = browserOf(request.headers);
    if (browser === "none") return [];
    return stepsOfVisit(await readEvents(true), kinds, browser, most);
  }

  /** POST /api/event. Always answers 204: a failure here must not trouble the page. */
  async function collect(request: Request) {
    try {
      await record(request, parseBody(await request.text()));
    } catch (error) {
      console.error("Could not record an event", error);
    }
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  }

  const notFound = () => new Response("Not found", { status: 404, headers: PRIVATE });
  const allowed = (url: URL) => same(url.searchParams.get("token") ?? "", viewToken());

  /**
   * GET /api/activity?token=... : the private page. With `highlight`, the ids of events separated by
   * commas, those events stand out in the table, and #highlight is the newest of them.
   */
  async function view(request: Request) {
    const url = new URL(request.url);
    if (!allowed(url)) return notFound();
    const verbose = url.searchParams.get("verbose") === "1";
    // The story needs what was typed, which is verbose.
    const html = renderActivity(await readEvents(true), {
      app: config.app,
      env: environment(),
      kinds,
      home: config.home,
      me: browserOf(request.headers),
      verbose,
      excluded: excluded(request.headers),
      recording: store() !== null,
      highlight: url.searchParams
        .get("highlight")
        ?.split(",")
        .filter((id) => EVENT_ID.test(id)),
    });
    return new Response(html, {
      headers: { ...PRIVATE, "Content-Type": "text/html; charset=utf-8" },
    });
  }

  /** POST to the private page: changes future recording for this browser only. */
  async function preferences(request: Request) {
    const url = new URL(request.url);
    if (!allowed(url)) return notFound();
    const origin = request.headers.get("origin");
    if (origin && origin !== url.origin) {
      return new Response("Forbidden", { status: 403, headers: PRIVATE });
    }
    const form = await request.formData().catch(() => undefined);
    const recording = form?.get("recording");
    if (recording !== "exclude" && recording !== "include") {
      return new Response("Invalid recording preference", { status: 400, headers: PRIVATE });
    }
    const exclude = recording === "exclude";
    const secure = url.protocol === "https:" ? "; Secure" : "";
    const query = url.searchParams.get("verbose") === "1" ? "?verbose=1" : "";
    return new Response(null, {
      status: 303,
      headers: {
        ...PRIVATE,
        Location: `/activity/${encodeURIComponent(url.searchParams.get("token")!)}${query}`,
        "Set-Cookie": `${EXCLUDE_COOKIE}=${exclude ? "1" : ""}; Max-Age=${exclude ? 365 * 24 * 60 * 60 : 0}; Path=/; HttpOnly; SameSite=Strict${secure}`,
      },
    });
  }

  return { collect, view, preferences, readEvents, recentSteps, store };
}

/**
 * The private page's token, from ACTIVITY_VIEW_TOKEN. Missing or short, a random value nobody
 * knows, so the page cannot be opened.
 */
function viewToken() {
  const token = process.env.ACTIVITY_VIEW_TOKEN ?? "";
  return token.length >= 16 ? token : randomBytes(24).toString("base64url");
}

/** Compares in constant time; any text may be given. */
function same(given: string, secret: string) {
  const a = Buffer.from(given, "utf8");
  const b = Buffer.from(secret, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

function readCookie(header: string | null, name: string) {
  for (const part of (header ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at >= 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return undefined;
}

function excluded(headers: Headers) {
  return readCookie(headers.get("cookie"), EXCLUDE_COOKIE) === "1";
}

function browserOf(headers: Headers) {
  const id = readCookie(headers.get("cookie"), BROWSER_COOKIE);
  return id && BROWSER_ID.test(id) ? id.slice(0, 12) : "none";
}

function header(headers: Headers, name: string) {
  const value = headers.get(name);
  if (!value) return undefined;
  try {
    return decodeURIComponent(value).slice(0, 60);
  } catch {
    return undefined;
  }
}
