import { describe, expect, it } from "vitest";
import { type ActivityEvent, BUILT_IN, type EventKind } from "../src/events.js";
import { stepsOfVisit, visitsOf } from "../src/story.js";

const KINDS: Record<string, EventKind> = {
  ...BUILT_IN,
  saved: { label: "Saved", describe: (e) => `${e.size} mm` },
  moved: { label: "Moved", story: (run) => `Moved ${run.map((e) => e.frame).join(" and ")}` },
};
const START = Date.parse("2027-01-01T14:02:00Z");

/** An event this many seconds after the start. */
const at = (seconds: number, type: string, detail: object = {}): ActivityEvent => ({
  id: String(seconds),
  ts: new Date(START + seconds * 1000).toISOString(),
  browser: "phone",
  type,
  level: KINDS[type]?.level,
  ...detail,
});

/** The lines of the only visit, as its time and text. */
function storyOf(events: ActivityEvent[], now = START + 86_400_000) {
  const [visit, ...others] = visitsOf(events, KINDS, now);
  expect(others).toEqual([]);
  return visit!.lines.map(({ ts, text }) => `${ts.slice(11, 16)} ${text}`);
}

describe("the story of a visit", () => {
  it("joins repeats, and leaves out clicks, scrolls and the page view", () => {
    const events = [
      at(0, "page_view"),
      at(60, "moved", { frame: 1 }),
      at(70, "click", { target: "button: Done" }),
      at(80, "moved", { frame: 3 }),
      at(120, "saved", { size: 200 }),
      at(130, "saved", { size: 300 }),
      at(180, "scrolled"),
    ];
    expect(storyOf(events)).toEqual([
      "14:03 Moved 1 and 3",
      "14:04 Saved: 300 mm (2 times)",
      "14:05 Left",
    ]);
  });

  it("puts a correction with the step it led to, even if it was recorded just after", () => {
    const typed = { target: "input: Width", text: "200", tried: ["20"] };
    for (const seconds of [50, 61]) {
      const events = [at(seconds, "typed", typed), at(60, "saved", { size: 200 })];
      expect(storyOf(events, START)).toEqual([
        "14:03 Saved: 200 mm (typed 20, corrected to 200)",
      ]);
    }
  });

  it("puts a correction with the nearest step when they come quickly", () => {
    const typed = { target: "input: Width", text: "200", tried: ["20"] };
    const events = [
      at(58, "moved", { frame: 1 }),
      at(59.9, "typed", typed),
      at(60, "saved", { size: 200 }),
    ];
    expect(storyOf(events, START)).toEqual([
      "14:02 Moved 1",
      "14:03 Saved: 200 mm (typed 20, corrected to 200)",
    ]);
  });

  it("tells what was typed but not used", () => {
    const events = [
      at(0, "saved", { size: 1 }),
      at(60, "typed", { target: "input: Name", text: "Kitchen" }),
      at(120, "typed", { target: "input: Name", tried: ["Hall"] }),
    ];
    expect(storyOf(events, START).slice(1)).toEqual([
      '14:03 Typed "Kitchen" in Name',
      '14:04 Typed "Hall" in Name, then cleared it',
    ]);
  });

  it("says when nothing was done", () => {
    const click = { target: "button: Home" };
    expect(storyOf([at(0, "page_view"), at(5, "click", click)], START)).toEqual([
      "14:02 Looked around: 1 tap",
    ]);
  });

  it("calls a visit idle only when nobody touched the page", () => {
    const idle = (...events: ActivityEvent[]) => visitsOf(events, KINDS, START)[0]!.idle;
    expect(idle(at(0, "page_view"), at(5, "tab_hidden"))).toBe(true);
    for (const type of ["click", "key_press", "typed", "scrolled", "saved", "page_error"]) {
      expect(idle(at(0, "page_view"), at(5, type))).toBe(false);
    }
  });

  it("starts a new visit after a long gap, and keeps browsers apart", () => {
    const events = [
      at(0, "saved", { size: 1 }),
      at(10, "saved", { size: 2, browser: "laptop" }),
      at(3600, "saved", { size: 3 }),
    ];
    const visits = visitsOf(events, KINDS, START + 3600_000);
    expect(visits.map(({ browser, lines }) => [browser, lines[0]!.text])).toEqual([
      ["phone", "Saved: 3 mm"],
      ["laptop", "Saved: 2 mm"],
      ["phone", "Saved: 1 mm"],
    ]);
  });
});

describe("the steps of the visit a browser is on", () => {
  const now = START + 200_000;
  const steps = (events: ActivityEvent[], most = 10) =>
    stepsOfVisit(events, KINDS, "phone", most, now).map(({ text, ids }) => [text, ids]);

  it("tells the newest steps in the story's words, with the events of each", () => {
    const events = [
      at(0, "page_view"),
      at(5, "saved", { size: 1 }),
      at(10, "moved", { frame: 1 }),
      at(15, "click", { target: "button: Done" }),
      at(16, "typed", { target: "input: Name", text: "Kitchen" }),
      at(20, "moved", { frame: 3 }),
      at(25, "saved", { size: 9, browser: "laptop" }),
      at(30, "saved", { size: 2 }),
    ];
    expect(steps(events, 2)).toEqual([
      ["Moved 1 and 3", ["10", "20"]],
      ["Saved: 2 mm", ["30"]],
    ]);
  });

  it("has none from an earlier visit, or for a browser that did nothing", () => {
    expect(steps([at(-3600, "saved", { size: 1 })])).toEqual([]);
    expect(steps([at(-3600, "saved", { size: 1 }), at(0, "page_view")])).toEqual([]);
    expect(steps([])).toEqual([]);
  });

  it("knows from verbose events that the visit went on", () => {
    const events = [at(-3000, "saved", { size: 1 }), at(-1500, "click"), at(0, "click")];
    expect(steps(events)).toEqual([["Saved: 1 mm", ["-3000"]]]);
  });
});
