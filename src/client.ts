// The browser side of the activity log. Reports are fire-and-forget: a failure is ignored. The
// browser id is a random value in a cookie, so that the activity page can tell browsers apart.

import { diagnosticText, MAX_STACK } from "./text.js";

const BROWSER_COOKIE = "activity_browser";
const YEAR_SECONDS = 365 * 24 * 60 * 60;
/** How long a changing value must stay unchanged before it is reported. */
const SETTLE_MS = 1500;
/** Verbose events are queued and sent together, to spare the database's allowance of commands. */
const BATCH_MS = 5000;
const MAX_BATCH = 100;
/** Page errors reported at most per page load, in case one repeats in a loop. */
const MAX_ERRORS = 20;
/** A scroll this soon after the person's own input is theirs, not the app's. */
const USER_SCROLL_MS = 1000;
const SCROLL_SETTLE_MS = 600;
const MODIFIER_KEYS = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock", "AltGraph", "Fn"]);

type Detail = Record<string, unknown>;

export interface ClientOptions {
  /**
   * A short name for what was clicked or had the focus, such as "button: Save". The default reads
   * labels and visible text. A site whose labels can hold private things must give its own.
   */
  describe?: (element: Element) => string | undefined;
  /** A selector of elements in which nothing that is typed is reported, key presses included. */
  unread?: string;
  /** False turns the verbose events off; page errors are still reported. */
  verbose?: boolean;
  /** The page's version, sent with every report. */
  version?: string;
  endpoint?: string;
}

/** The kinds of input whose text is never read, as it is secret or not typed. */
const UNREAD_INPUTS = new Set([
  "button",
  "checkbox",
  "color",
  "file",
  "hidden",
  "image",
  "password",
  "radio",
  "range",
  "reset",
  "submit",
]);

type TextBox = HTMLInputElement | HTMLTextAreaElement;

function textBox(target: EventTarget | null): TextBox | undefined {
  const box = target as TextBox | null;
  const tag = box?.tagName?.toLowerCase();
  const read = tag === "textarea" || (tag === "input" && !UNREAD_INPUTS.has(box!.type));
  return read ? box! : undefined;
}

/** Reads the element's labels, or else its visible text. */
export function describeElement(element: Element): string | undefined {
  const hit =
    element.closest("button, a, select, input, textarea, label, summary, [role], tr, li") ??
    element;
  const kind = hit.getAttribute("role") ?? hit.tagName.toLowerCase();
  const field = hit as HTMLInputElement;
  const label =
    hit.getAttribute("aria-label") ??
    hit.getAttribute("title") ??
    (field.labels?.[0]?.textContent || undefined) ??
    (hit.matches("select, input, textarea") ? field.name || undefined : undefined) ??
    ((hit as HTMLElement).innerText || hit.textContent);
  const text = (label ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
  return text ? `${kind}: ${text}` : kind;
}

export function createActivityClient(options: ClientOptions = {}) {
  const { describe = describeElement, verbose = true, endpoint = "/api/event" } = options;
  let viewed = false;
  let watching = false;
  let errors = 0;
  let queued: ({ type: string; at: number } & Detail)[] = [];
  let queuedBytes = 0;
  let batchTimer: ReturnType<typeof setTimeout> | undefined;
  const settling = new Map<string, { timer: ReturnType<typeof setTimeout>; send: () => void }>();
  let flushesOnLeave = false;
  const sending = new Set<Promise<unknown>>();

  function ensureBrowserId() {
    if (new RegExp(`(^|; )${BROWSER_COOKIE}=`).test(document.cookie)) return;
    const bytes = crypto.getRandomValues(new Uint8Array(18));
    const id = btoa(String.fromCharCode(...bytes))
      .replace(/\+/g, "-")
      .replace(/\//g, "_");
    const secure = location.protocol === "https:" ? "; Secure" : "";
    document.cookie = `${BROWSER_COOKIE}=${id}; Max-Age=${YEAR_SECONDS}; Path=/; SameSite=Lax${secure}`;
  }

  function send(body: Detail) {
    try {
      ensureBrowserId();
    } catch {
      // Cookies blocked: the event is recorded without a browser.
    }
    try {
      const sent = fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, version: options.version }),
        keepalive: true,
      })
        .catch(() => undefined)
        .finally(() => sending.delete(sent));
      sending.add(sent);
    } catch {
      // Reporting must never break the page.
    }
  }

  function flush() {
    clearTimeout(batchTimer);
    batchTimer = undefined;
    if (queued.length === 0) return;
    const now = performance.now();
    const events = queued.map(({ at, ...event }) => ({ ...event, ago: Math.round(now - at) }));
    queued = [];
    queuedBytes = 0;
    send({ type: "batch", events });
  }

  /** Adds an event to the next batch. */
  function queue(type: string, detail: Detail = {}) {
    const event = { ...detail, type, at: performance.now() };
    const bytes = new TextEncoder().encode(JSON.stringify(event)).length;
    // Leaves room for the batch's wrapper under the server's limit.
    if (queued.length && queuedBytes + bytes > 24_000) flush();
    queued.push(event);
    queuedBytes += bytes;
    if (queued.length >= MAX_BATCH) flush();
    else batchTimer ??= setTimeout(flush, BATCH_MS);
  }

  /** Reports one event at once. */
  function report(type: string, detail: Detail = {}) {
    send({ ...detail, type });
  }

  /** Reports every value that has yet to settle. */
  function settle() {
    for (const pending of settling.values()) {
      clearTimeout(pending.timer);
      pending.send();
    }
  }

  /** Sends all that is waiting. Resolves once every report has arrived or failed. */
  async function sendWaiting() {
    settle();
    flush();
    await Promise.all(sending);
  }

  /** Once per page load. */
  function pageView(detail: Detail = {}) {
    if (viewed) return;
    viewed = true;
    report("page_view", detail);
  }

  /**
   * Reports a value that changes in steps, such as a slider, once it has settled, or when the page
   * is left. A later call with the same key replaces an earlier one.
   */
  function reportSettled(type: string, detail: Detail = {}, key = type) {
    if (!flushesOnLeave) {
      flushesOnLeave = true;
      addEventListener("pagehide", settle);
    }
    clearTimeout(settling.get(key)?.timer);
    const sendNow = () => {
      settling.delete(key);
      report(type, detail);
    };
    settling.set(key, { send: sendNow, timer: setTimeout(sendNow, SETTLE_MS) });
  }

  /** Starts reporting page errors and, unless turned off, the verbose events. Once per load. */
  function watch() {
    if (watching) return;
    watching = true;

    const error = (message: string, source?: string, stack?: unknown) => {
      if (++errors > MAX_ERRORS) return;
      queue("page_error", {
        message: diagnosticText(message, 200),
        source: diagnosticText(source, 160),
        stack: diagnosticText(stack, MAX_STACK, true),
      });
    };
    addEventListener("error", (e) => {
      const file = diagnosticText(e.filename, 1000)?.split("/").pop();
      error(
        e.message || String(e.error),
        file ? `${file}:${e.lineno}:${e.colno}` : undefined,
        e.error?.stack,
      );
    });
    addEventListener("unhandledrejection", (e) =>
      error(
        e.reason instanceof Error ? e.reason.message : String(e.reason),
        undefined,
        e.reason?.stack,
      ),
    );
    addEventListener("pagehide", flush);

    if (!verbose) {
      addEventListener("visibilitychange", () => document.hidden && flush());
      return;
    }

    const name = (target: EventTarget | null) => {
      const element = target as Element | null;
      return element ? describe(element) : undefined;
    };

    addEventListener(
      "click",
      (e) => {
        const target = name(e.target);
        if (target) queue("click", { target });
      },
      { capture: true },
    );

    const isUnread = (target: EventTarget | null) =>
      !!options.unread && !!(target as Element | null)?.closest?.(options.unread);
    const readBox = (target: EventTarget | null) =>
      isUnread(target) ? undefined : textBox(target);

    let lastInput = 0;
    const input = () => {
      lastInput = performance.now();
    };
    for (const type of ["wheel", "touchmove", "pointerdown"]) {
      addEventListener(type, input, { capture: true, passive: true });
    }

    addEventListener(
      "keydown",
      (e) => {
        input();
        if (e.repeat || MODIFIER_KEYS.has(e.key) || isUnread(e.target)) return;
        const element = e.target as HTMLInputElement;
        const secret = element.type === "password";
        const key = [
          e.ctrlKey && "Ctrl",
          e.altKey && "Alt",
          e.metaKey && "Meta",
          e.key === " " ? "Space" : e.key,
        ]
          .filter(Boolean)
          .join("+");
        queue("key_press", {
          key: secret ? "(hidden)" : key,
          target: e.target === document.body ? undefined : name(e.target),
        });
      },
      { capture: true },
    );

    // What was typed in a text box, once it is left or sent, and what was typed there and then taken
    // out. Phone keyboards often name no keys, so the key presses alone do not say.
    const drafts = new WeakMap<TextBox, { last: string; typing: boolean; tried: string[] }>();
    const draftOf = (box: TextBox) => {
      const draft = drafts.get(box) ?? { last: box.defaultValue ?? "", typing: false, tried: [] };
      drafts.set(box, draft);
      return draft;
    };
    addEventListener(
      "focusin",
      (e) => {
        // The page has put something else in the box since.
        const box = readBox(e.target);
        if (box && drafts.get(box)?.last !== box.value) {
          drafts.set(box, { last: box.value, typing: false, tried: [] });
        }
      },
      { capture: true },
    );
    addEventListener(
      "input",
      (e) => {
        const box = readBox(e.target);
        // A number box has no value while it holds half a number, such as "20.".
        if (!box || box.validity?.badInput) return;
        const draft = draftOf(box);
        const shorter = box.value.length < draft.last.length;
        if (shorter && draft.typing) draft.tried.push(draft.last);
        draft.typing = !shorter;
        draft.last = box.value;
      },
      { capture: true },
    );
    addEventListener(
      "change",
      (e) => {
        const box = readBox(e.target);
        if (!box) return;
        const draft = draftOf(box);
        const tried = draft.tried.filter((text) => text !== box.value);
        // Still typed text, so coming back to change it is a correction.
        drafts.set(box, { last: box.value, typing: draft.typing, tried: [] });
        queue("typed", { target: name(box), text: box.value, tried: tried.slice(-3) });
      },
      { capture: true },
    );

    const scrolls = new Map<Element, ReturnType<typeof setTimeout>>();
    addEventListener(
      "scroll",
      (e) => {
        if (performance.now() - lastInput > USER_SCROLL_MS) return;
        const element = e.target === document ? document.scrollingElement : (e.target as Element);
        if (!element) return;
        clearTimeout(scrolls.get(element));
        scrolls.set(
          element,
          setTimeout(() => {
            scrolls.delete(element);
            const room = element.scrollHeight - element.clientHeight;
            const down = room > 0 ? Math.round((element.scrollTop / room) * 100) : 0;
            const first = typeof element.className === "string" ? element.className : "";
            queue("scrolled", {
              panel: first.split(" ")[0] || element.tagName.toLowerCase(),
              percent: Math.max(0, Math.min(100, down)),
            });
          }, SCROLL_SETTLE_MS),
        );
      },
      { capture: true, passive: true },
    );

    addEventListener("visibilitychange", () => {
      queue(document.hidden ? "tab_hidden" : "tab_shown");
      if (document.hidden) flush();
    });
  }

  return { pageView, report, reportSettled, queue, sendWaiting, watch };
}
