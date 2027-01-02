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

  it("sends all that is waiting when asked, and waits for it to arrive", async () => {
    let arrive = () => {};
    post.mockReturnValue(new Promise<void>((resolve) => (arrive = resolve)));
    const client = createActivityClient();
    client.reportSettled("zoomed", { zoom: 2 });
    client.queue("click", { target: "button: Save" });
    const done = vi.fn();
    const waiting = client.sendWaiting().then(done);
    expect(sent().map(({ type }) => type)).toEqual(["zoomed", "batch"]);
    await vi.advanceTimersByTimeAsync(0);
    expect(done).not.toHaveBeenCalled();
    arrive();
    await waiting;
    vi.advanceTimersByTime(5000);
    expect(post).toHaveBeenCalledTimes(2);
  });

  it("does not wait for ever on reports that fail", async () => {
    post.mockRejectedValue(new Error("offline"));
    const client = createActivityClient();
    client.report("saved");
    await client.sendWaiting();
  });

  it("reports nothing typed in an unread box", () => {
    createActivityClient({ describe: () => "textarea", unread: ".private" }).watch();
    const box = { tagName: "TEXTAREA", value: "Secret", closest: () => ({}) };
    for (const type of ["focusin", "keydown", "input", "change"]) {
      const event = Object.assign(new Event(type), { key: "S" });
      Object.defineProperty(event, "target", { value: box });
      target.dispatchEvent(event);
    }
    vi.advanceTimersByTime(5000);
    expect(sent()).toEqual([]);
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

  describe("what was typed", () => {
    /** What is sent after a box has held each of these values in turn. */
    function typedAfter(values: string[], box: object = { tagName: "INPUT", type: "text" }) {
      createActivityClient({ describe: () => "input: Width" }).watch();
      const send = (type: string) => {
        const event = new Event(type);
        Object.defineProperty(event, "target", { value: box });
        target.dispatchEvent(event);
      };
      for (const value of values) {
        Object.assign(box, { value });
        send("input");
      }
      send("change");
      vi.advanceTimersByTime(5000);
      return sent().flatMap(({ events }) =>
        events.map(({ text, tried }: { text: string; tried: string[] }) => ({ text, tried })),
      );
    }

    it("is sent once, when the box is left", () => {
      expect(typedAfter(["2", "20", "200"])).toEqual([{ text: "200", tried: [] }]);
    });

    it("comes with what was typed and then taken out", () => {
      const values = ["3", "35", "3", "", "2", "20", "200"];
      expect(typedAfter(values)).toEqual([{ text: "200", tried: ["35"] }]);
    });

    it("leaves out what the box held to begin with", () => {
      const box = { tagName: "INPUT", type: "number", defaultValue: "150" };
      expect(typedAfter(["2", "20"], box)).toEqual([{ text: "20", tried: [] }]);
    });

    it("comes with what was sent before, when the box is changed again", () => {
      const box = { tagName: "INPUT", type: "text" };
      typedAfter(["2", "20"], box);
      post.mockClear();
      // The first page's watcher hears these too, and sends first.
      const [again] = typedAfter(["2", "", "2", "20", "200"], box);
      expect(again).toEqual({ text: "200", tried: ["20"] });
    });

    it("is never sent from a password box", () => {
      expect(typedAfter(["secret"], { tagName: "INPUT", type: "password" })).toEqual([]);
    });
  });

  it("never throws into the page", () => {
    vi.stubGlobal("fetch", () => {
      throw new Error("offline");
    });
    expect(() => createActivityClient().report("saved")).not.toThrow();
  });
});
