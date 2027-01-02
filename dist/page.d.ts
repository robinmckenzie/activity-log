import type { ActivityEvent, EventKind } from "./events.js";
/** The verbose events shown at most, latest first. */
export declare const VERBOSE_SHOWN = 2000;
/**
 * The colour (an index into PASTELS) of each of `newestFirst`'s events: one colour per session, a
 * session being one browser's events with no gap longer than VISIT_GAP_MS. A new session takes
 * the colour not in use that was used longest ago.
 */
export declare function sessionColours(newestFirst: ActivityEvent[]): number[];
export interface PageOptions {
    app: string;
    env: string;
    kinds: Record<string, EventKind>;
    home?: string;
    me?: string;
    verbose?: boolean;
    excluded?: boolean;
    recording?: boolean;
    /** The ids of events to highlight, which are shown however old or verbose. */
    highlight?: string[];
}
/** `all` holds the verbose events too, which the tables show only with `verbose`. */
export declare function renderActivity(all: ActivityEvent[], options: PageOptions): string;
