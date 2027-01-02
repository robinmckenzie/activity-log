import { Redis } from "@upstash/redis";
import { type ActivityEvent, type EventKind } from "./events.js";
import { type StepTaken } from "./story.js";
export type { ActivityEvent, Detail, EventKind } from "./events.js";
export type { StepTaken } from "./story.js";
export { line } from "./text.js";
export declare const RETENTION_MS: number;
/** The cookie the page keeps its browser id in. */
export declare const BROWSER_COOKIE = "activity_browser";
/** Set only from the private activity page, for that host and browser. */
export declare const EXCLUDE_COOKIE = "activity_excluded";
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
export declare function createActivityLog(config: ActivityConfig): {
    collect: (request: Request) => Promise<Response>;
    view: (request: Request) => Promise<Response>;
    preferences: (request: Request) => Promise<Response>;
    readEvents: (verbose?: boolean, now?: Date) => Promise<ActivityEvent[]>;
    recentSteps: (request: Request, most: number) => Promise<StepTaken[]>;
    store: () => Redis | null;
};
