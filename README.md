# activity-log

A small private activity log for Vercel sites built with Vite: who used the site and what they did,
kept in Upstash Redis and shown on a page only you can open.

Kept for each event: what happened, an anonymous browser id (a random value in a cookie), country
and region from Vercel, whether the browser is a phone, and the page's version. No IP addresses;
user agents only with page errors. Events are dropped after 180 days. Without a database nothing is
recorded and the site works as before.

## Install

```bash
npm install github:robinmckenzie/activity-log#v0.1.1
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
activity.watch(); // page errors, clicks, key presses, scrolls
activity.pageView();
activity.report("saved", { count: 2 });
```

**Check what `watch()` sends.** By default it names a click after the element's labels and visible
text. If those can hold anything private, give `createActivityClient` your own `describe`.
Characters typed in a text box are sent as `(hidden)`, as is every key in a password box.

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

"Exclude this browser" on the private page leaves your own visits out.

## Develop

`npm test`, `npm run typecheck`, `npm run build`. `dist/` is committed, so that installing needs no
build: rebuild before committing. Release by tagging.
