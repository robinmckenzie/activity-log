import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createActivityClient } from "../src/client.js";

let target: EventTarget;
let post: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.useFakeTimers();
  target = new EventTarget();
  post = vi.fn().mockResolvedValue({});
  vi.stubGlobal("fetch", post);
  vi.stubGlobal("addEventListener", target.addEventListener.bind(target));
  vi.stubGlobal("document", { cookie: "activity_browser=already-set", hidden: false });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const emit = (type: string, fields: object = {}) =>
  target.dispatchEvent(Object.assign(new Event(type), fields));
const sent = () => post.mock.calls.map(([, init]) => JSON.parse(init.body));

describe("the sender", () => {
  it("reports a page view once", () => {
    const client = createActivityClient();
    client.pageView();
    client.pageView();
    expect(sent()).toEqual([{ type: "page_view" }]);
  });

  it("reports a changing value once it settles", () => {
    const client = createActivityClient();
    client.reportSettled("zoomed", { zoom: 1 });
    client.reportSettled("zoomed", { zoom: 2 });
    vi.advanceTimersByTime(1500);
    expect(sent()).toEqual([{ type: "zoomed", zoom: 2 }]);
  });

  it("reports a value still settling when the page is left", () => {
    const client = createActivityClient();
    client.reportSettled("zoomed", { zoom: 3 });
    emit("pagehide");
    vi.advanceTimersByTime(1500);
    expect(sent()).toEqual([{ type: "zoomed", zoom: 3 }]);
  });

  it("batches clicks, named by the site's describer, and page errors", () => {
    const client = createActivityClient({ describe: () => "button: Named by the site" });
    client.watch();
    emit("click");
    // An event with no target is not named.
    const element = {};
    const click = new Event("click");
    Object.defineProperty(click, "target", { value: element });
    target.dispatchEvent(click);
    emit("error", { message: "Broke", filename: "", error: undefined });
    vi.advanceTimersByTime(5000);
    expect(sent()).toHaveLength(1);
    expect(sent()[0].events.map((e: { type: string }) => e.type)).toContain("page_error");
  });

  it("never throws into the page", () => {
    vi.stubGlobal("fetch", () => {
      throw new Error("offline");
    });
    expect(() => createActivityClient().report("saved")).not.toThrow();
  });
});
