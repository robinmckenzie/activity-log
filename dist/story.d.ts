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
    /** Only opened the page, as Vercel does to picture each deployment. */
    idle: boolean;
    lines: Line[];
}
type Kinds = Record<string, EventKind>;
export interface StepTaken extends Line {
    /** The ids of the events it tells. */
    ids: string[];
}
/**
 * The newest steps of the visit a browser is on, oldest first. None if it has been quiet for longer
 * than a visit's gap. Verbose events only show that the visit went on.
 */
export declare function stepsOfVisit(events: ActivityEvent[], kinds: Kinds, browser: string, most: number, now?: number): StepTaken[];
/** Every visit with its story, latest first. */
export declare function visitsOf(events: ActivityEvent[], kinds: Kinds, now?: number): Visit[];
export {};
