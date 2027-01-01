import type { ActivityEvent, EventKind } from "./events.js";
/** A browser's visit ends when it has been quiet for this long. */
export declare const VISIT_GAP_MS: number;
export interface Line {
    ts: string;
    text: string;
}
export interface Visit {
    browser: string;
    start: string;
    end: string;
    phone: boolean;
    places: string[];
    lines: Line[];
}
type Kinds = Record<string, EventKind>;
/** Every visit with its story, latest first. */
export declare function visitsOf(events: ActivityEvent[], kinds: Kinds, now?: number): Visit[];
export {};
