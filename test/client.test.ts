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

  describe("key presses", () => {
    /** The keys reported for presses made in one element. */
    function keysSent(element: object, presses: object[]) {
      createActivityClient({ describe: () => "box" }).watch();
      for (const press of presses) {
        const event = Object.assign(new Event("keydown"), press);
        Object.defineProperty(event, "target", { value: element });
        target.dispatchEvent(event);
      }
      vi.advanceTimersByTime(5000);
      return sent()[0].events.map((e: { key: string }) => e.key);
    }
    const typed = [{ key: "Z" }, { key: " " }, { key: "7" }, { key: "\u{1F600}" }];
    const hidden = typed.map(() => "(hidden)");

    it.each([
      ["a text input", { tagName: "INPUT", type: "text" }],
      ["a number input", { tagName: "INPUT", type: "number" }],
      ["a textarea", { tagName: "TEXTAREA", type: "textarea" }],
      ["editable text", { tagName: "DIV", isContentEditable: true }],
    ])("hides the characters typed in %s", (_, element) => {
      expect(keysSent(element, typed)).toEqual(hidden);
    });

    it("hides a character typed with AltGr", () => {
      const euro = { key: "\u20ac", ctrlKey: true, altKey: true };
      expect(keysSent({ tagName: "INPUT", type: "text" }, [euro])).toEqual(["(hidden)"]);
    });

    it("still names the keys and shortcuts that type nothing", () => {
      const presses = [{ key: "Enter" }, { key: "Backspace" }, { key: "v", ctrlKey: true }];
      const keys = keysSent({ tagName: "INPUT", type: "text" }, presses);
      expect(keys).toEqual(["Enter", "Backspace", "Ctrl+v"]);
    });

    it("accepts the key press without a key that autofill sends", () => {
      expect(keysSent({ tagName: "INPUT", type: "text" }, [{}])).toHaveLength(1);
    });

    it("hides every key in a password box", () => {
      const keys = keysSent({ tagName: "INPUT", type: "password" }, [{ key: "Enter" }]);
      expect(keys).toEqual(["(hidden)"]);
    });

    it("names keys pressed outside a text box", () => {
      expect(keysSent({ tagName: "BUTTON", type: "submit" }, [{ key: " " }])).toEqual(["Space"]);
    });
  });

  it("never throws into the page", () => {
    vi.stubGlobal("fetch", () => {
      throw new Error("offline");
    });
    expect(() => createActivityClient().report("saved")).not.toThrow();
  });
});
