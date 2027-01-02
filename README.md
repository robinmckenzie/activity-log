# activity-log

A small private activity log for Vercel sites built with Vite: who used the site and what they did,
kept in Upstash Redis and shown on a page only you can open. The page starts with the story of each
visit, in a few short lines, with every event in a table below. Visits that only opened the page,
as Vercel makes to picture each deployment, are folded into a count.

Kept for each event: what happened, an anonymous browser id (a random value in a cookie), country
and region from Vercel, whether the browser is a phone, and the page's version. No IP addresses;
user agents only with page errors. Events are dropped after 180 days. Without a database nothing is
recorded and the site works as before.

## Install

```bash
npm install github:robinmckenzie/activity-log#v0.2.0
```

## Use

`api/_log.ts`, with the site's own events:

```ts
import { createActivityLog } from "@robinmckenzie/activity-log/server";

export const log = createActivityLog({
  app: "My Site",
  prefix: "my-site",
  events: {
    saved: {
      label: "Saved",
      parse: (body) => (typeof body.count === "number" ? { count: body.count } : undefined),
      describe: (event) => `${event.count} saved`,
      // Successive events as one sentence of the visit's story.
      story: (run) => `Saved ${run.reduce((sum, event) => sum + Number(event.count), 0)} things`,
    },
  },
});
```

`api/event.ts`:

```ts
import { log } from "./_log.js";

export const POST = log.collect;
```

`api/activity.ts`:

```ts
import { log } from "./_log.js";

export const GET = log.view;
export const POST = log.preferences;
```

In the page:

```ts
import { createActivityClient } from "@robinmckenzie/activity-log/client";

export const activity = createActivityClient();
activity.watch(); // page errors, clicks, key presses, what was typed, scrolls
activity.pageView();
activity.report("saved", { count: 2 });
```

**Check what `watch()` sends.** By default it names a click after the element's labels and visible
text. If those can hold anything private, give `createActivityClient` your own `describe`.
It sends what is typed in every text box except a password box.

To keep what is typed in a box out of the log, give `createActivityClient` a selector of it, such as
`unread: ".private"`. `await activity.sendWaiting()` sends the reports still waiting in the page.

`vercel.json`:

```json
{ "rewrites": [{ "source": "/activity/:token", "destination": "/api/activity?token=:token" }] }
```

`vite.config.ts`, so that `/api` works on the development server:

```ts
import { activityDevApi } from "@robinmckenzie/activity-log/vite";

export default defineConfig({ plugins: [activityDevApi()] });
```

## Set up

| Variable              | Purpose                                                          |
| --------------------- | ---------------------------------------------------------------- |
| `KV_REST_API_URL`     | Upstash Redis, as Vercel's integration names it                  |
| `KV_REST_API_TOKEN`   | Upstash Redis                                                    |
| `ACTIVITY_VIEW_TOKEN` | Opens the private page at `/activity/<token>`; 16 characters or more |

`npx activity-link <site addresses>` makes the token in `.env.local` and writes the page's links to
`.env.activity-urls.txt`, printing neither. Copy the token to the site's Vercel environment
variables. Each environment has its own events.

Add `?highlight=<event ids, with commas between them>#highlight` to the private page's address to pick
out those events and scroll to the newest. `log.recentSteps(request, 10)` gives the last ten things
that request's browser did on its visit, in the story's words, with their event ids.

"Exclude this browser" on the private page leaves your own visits out.

## Develop

`npm test`, `npm run typecheck`, `npm run build`. `dist/` is committed, so that installing needs no
build: rebuild before committing. Release by tagging.
