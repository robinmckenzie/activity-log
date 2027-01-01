/** What an event says, apart from who and where. */
export type Detail = Record<string, unknown>;
export interface ActivityEvent extends Detail {
    id: string;
    /** ISO time, UTC. */
    ts: string;
    type: string;
    /** Absent on ordinary events. */
    level?: "verbose" | "error";
    /** The first 12 characters of the page's browser id, or "none". */
    browser: string;
    phone?: true;
    country?: string;
    region?: string;
    /** Page errors only: the browser's user agent. */
    agent?: string;
    version?: string;
}
export interface EventKind {
    /** The event's name on the activity page. */
    label: string;
    level?: "verbose" | "error";
    /**
     * The detail to keep from what the page sent, or undefined to refuse the event. Keep only known,
     * checked fields. Without it, nothing but the event itself is kept.
     */
    parse?: (body: Record<string, unknown>) => Detail | undefined;
    /** The event's detail as one line on the activity page. */
    describe?: (event: ActivityEvent) => string;
    /**
     * Successive events of this type as one sentence of the visit's story, or undefined to leave them
     * out. Without it, an ordinary event is told by its label and detail, and a verbose one left out.
     */
    story?: (run: ActivityEvent[]) => string | undefined;
}
export declare const BUILT_IN: Record<string, EventKind>;
