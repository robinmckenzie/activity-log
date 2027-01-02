import type { Redis } from "@upstash/redis";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createActivityLog, RETENTION_MS } from "../src/server.js";

const TOKEN = "a-token-long-enough-to-use";

function fakeRedis() {
  const sets = new Map<string, { score: number; member: string }[]>();
  const redis = {
    pipeline() {
      const run: (() => void)[] = [];
      return {
        zadd(key: string, ...items: { score: number; member: string }[]) {
          run.push(() => sets.set(key, [...(sets.get(key) ?? []), ...items]));
        },
        zremrangebyscore(key: string, _: number, max: number) {
          run.push(() =>
            sets.set(
              key,
              (sets.get(key) ?? []).filter((item) => item.score > max),
            ),
          );
        },
        async exec() {
          for (const step of run) step();
        },
      };
    },
    async zrange(key: string) {
      return (sets.get(key) ?? []).map((item) => item.member);
    },
  };
  return { sets, redis: redis as unknown as Redis };
}

function setup() {
  const fake = fakeRedis();
  const log = createActivityLog({
    app: "Test <site>",
    prefix: "test",
    store: () => fake.redis,
    events: {
      saved: {
        label: "Saved",
        parse: (b) => (typeof b.count === "number" ? { count: b.count } : undefined),
        describe: (e) => `${e.count} saved`,
      },
    },
  });
  const post = (body: unknown, headers: Record<string, string> = {}) =>
    log.collect(
      new Request("https://site.test/api/event", {
        method: "POST",
        headers,
        body: typeof body === "string" ? body : JSON.stringify(body),
      }),
    );
  const stored = (name = "events") =>
    (fake.sets.get(`test:activity:development:${name}`) ?? []).map((i) => JSON.parse(i.member));
  return { ...fake, log, post, stored };
}

beforeEach(() => {
  vi.stubEnv("ACTIVITY_VIEW_TOKEN", TOKEN);
  vi.stubEnv("VERCEL_ENV", "");
});
afterEach(() => vi.unstubAllEnvs());

describe("recording", () => {
  it("saves who, where and only the parsed detail", async () => {
    const { post, stored } = setup();
    const response = await post(
      { type: "saved", count: 2, secret: "no", browser: "forged" },
      {
        cookie: "activity_browser=abcdefghijklmnopqrstuvwx",
        "user-agent": "Android Mobile",
        "x-vercel-ip-country": "GB",
      },
    );
    expect(response.status).toBe(204);
    const [event] = stored();
    expect(event).toMatchObject({
      type: "saved",
      count: 2,
      browser: "abcdefghijkl",
      phone: true,
      country: "GB",
    });
    expect(event).not.toHaveProperty("secret");
    expect(event).not.toHaveProperty("agent");
  });

  it("refuses unknown and malformed events", async () => {
    const { post, stored } = setup();
    for (const body of [
      "not json",
      "null",
      { type: "nonsense" },
      { type: "constructor" },
      { type: "__proto__" },
      { type: "saved" },
      { type: "page_view", padding: "x".repeat(3000) },
    ]) {
      expect((await post(body)).status).toBe(204);
    }
    expect(stored()).toEqual([]);
  });

  it("keeps verbose events apart and drops old ones", async () => {
    const { post, stored, sets } = setup();
    sets.set("test:activity:development:events", [
      { score: Date.now() - RETENTION_MS - 1000, member: "{}" },
    ]);
    await post({
      type: "batch",
      events: [
        { type: "click", target: "button: Save", ago: 100 },
        { type: "page_error", message: "Bad https://x.test/a.js?key=secret:1:2" },
        { type: "page_view" },
      ],
    });
    expect(stored("verbose").map((e) => e.type)).toEqual(["click"]);
    expect(stored().map((e) => e.type)).toEqual(["page_error"]);
    expect(stored()[0].message).toBe("Bad https://x.test/a.js:1:2");
  });

  it("removes image data and file names from errors", async () => {
    const { post, stored } = setup();
    await post({ type: "page_error", message: "data:image/png;base64,AAAA and IMG_2041.HEIC" });
    expect(stored()[0].message).toBe("data:[removed] and [image]");
  });

  it("records nothing for an excluded browser or without a database", async () => {
    const { post, stored } = setup();
    await post({ type: "page_view" }, { cookie: "activity_excluded=1" });
    expect(stored()).toEqual([]);
    const bare = createActivityLog({ app: "Bare", prefix: "bare", store: () => null });
    const request = new Request("https://site.test/api/event", {
      method: "POST",
      body: '{"type":"page_view"}',
    });
    expect((await bare.collect(request)).status).toBe(204);
    expect(await bare.readEvents()).toEqual([]);
  });

  it("still answers when the database fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const log = createActivityLog({
      app: "Broken",
      prefix: "broken",
      store: () => {
        throw new Error("down");
      },
    });
    const request = new Request("https://site.test/api/event", {
      method: "POST",
      body: '{"type":"page_view"}',
    });
    expect((await log.collect(request)).status).toBe(204);
  });
});

describe("the private page", () => {
  const url = (token: string) => `https://site.test/api/activity?token=${token}`;

  it("needs the token, and cannot be opened without a long one", async () => {
    const { log } = setup();
    expect((await log.view(new Request(url("wrong")))).status).toBe(404);
    vi.stubEnv("ACTIVITY_VIEW_TOKEN", "short");
    expect((await log.view(new Request(url("short")))).status).toBe(404);
  });

  it("shows the events, escaped", async () => {
    const { log, post } = setup();
    await post({ type: "saved", count: 3 });
    await post({ type: "page_error", message: "<img onerror=x>" });
    const response = await log.view(new Request(url(TOKEN)));
    const html = await response.text();
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(html).toContain("Test &#60;site&#62; activity");
    expect(html).toContain("3 saved");
    expect(html).not.toContain("<img onerror");
  });

  it("starts with the story, and keeps verbose events out of the tables", async () => {
    const { log, post } = setup();
    const typed = { type: "typed", target: "input: Name", text: "Kitchen", tried: ["Kit"] };
    await post({ type: "batch", events: [{ type: "click", target: "button: New" }, typed] });
    const html = await (await log.view(new Request(url(TOKEN)))).text();
    expect(html).toContain("Typed &#34;Kitchen&#34; in Name, after &#34;Kit&#34;");
    expect(html).toMatch(/<h3>[^<]*, \d\d:\d\d:\d\d/);
    expect(html).toMatch(/<time>\d\d:\d\d:\d\d<\/time>/);
    expect(html).not.toContain("button: New");
  });

  it("folds away a visit that only opened the page", async () => {
    const { log, post } = setup();
    await post({ type: "page_view" });
    const html = async () => (await log.view(new Request(url(TOKEN)))).text();
    const summary = "<summary>1 visit that only opened the page</summary>";
    expect(await html()).toContain(summary);
    await post({ type: "saved", count: 3 });
    expect(await html()).not.toContain(summary);
  });

  it("highlights exactly the events asked for, and anchors the newest", async () => {
    const { log, post, stored } = setup();
    for (const count of [1, 2, 3]) await post({ type: "saved", count });
    await post({ type: "batch", events: [{ type: "click", target: "button: New" }] });
    const [first, second] = stored();
    const [click] = stored("verbose");
    const open = async (query: string) =>
      (await log.view(new Request(url(TOKEN) + query))).text();
    const rowsOf = (html: string) => html.match(/<tr[^>]*class="[^"]*highlight"[^>]*>.*?<\/tr>/g);

    const ids = [first.id, second.id, click.id].join();
    const html = await open(`&highlight=${ids},"><script>`);
    expect(rowsOf(html)).toHaveLength(3);
    expect(html).toContain("Highlighted: 3.<");
    expect(html).toContain("button: New");
    expect(html.match(/id=highlight/g)).toHaveLength(1);
    expect(html).not.toContain("<script>");

    const gone = await open("&highlight=20200101T000000000Z-00000000");
    expect(rowsOf(gone)).toBeNull();
    expect(gone).toContain("<p class=note id=highlight>");
    expect(await open("")).not.toContain("highlight");
  });

  it("highlights an event older than the latest the table shows", async () => {
    const { log, post, stored } = setup();
    await post({ type: "saved", count: 12345 });
    const events = Array.from({ length: 100 }, () => ({ type: "saved", count: 1 }));
    for (let i = 0; i < 5; i++) await post({ type: "batch", events });
    const html = async (query: string) =>
      (await log.view(new Request(url(TOKEN) + query))).text();
    const told = "<td>12345 saved</td>";
    expect(await html("")).not.toContain(told);
    expect(await html(`&highlight=${stored()[0].id}`)).toContain(told);
  });

  it("excludes this browser, from its own origin only", async () => {
    const { log } = setup();
    const submit = (origin: string) =>
      log.preferences(
        new Request(url(TOKEN), {
          method: "POST",
          headers: { origin, "content-type": "application/x-www-form-urlencoded" },
          body: "recording=exclude",
        }),
      );
    expect((await submit("https://elsewhere.test")).status).toBe(403);
    const response = await submit("https://site.test");
    expect(response.status).toBe(303);
    expect(response.headers.get("set-cookie")).toContain("activity_excluded=1");
    expect(response.headers.get("location")).toBe(`/activity/${TOKEN}`);
  });
});

describe("the recent steps", () => {
  it("are those of the browser that asks, and none without a browser id", async () => {
    const { log, post, stored } = setup();
    const cookie = "activity_browser=abcdefghijklmnopqrstuvwx";
    await post({ type: "saved", count: 2 }, { cookie });
    await post({ type: "saved", count: 9 });
    const ask = (headers: Record<string, string>) =>
      log.recentSteps(new Request("https://site.test/api/ideas", { headers }), 10);
    const { id, ts } = stored()[0];
    expect(await ask({ cookie })).toEqual([{ ts, text: "Saved: 2 saved", ids: [id] }]);
    expect(await ask({})).toEqual([]);
  });
});
