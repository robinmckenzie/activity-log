type Detail = Record<string, unknown>;
export interface ClientOptions {
    /**
     * A short name for what was clicked or had the focus, such as "button: Save". The default reads
     * labels and visible text. A site whose labels can hold private things must give its own.
     */
    describe?: (element: Element) => string | undefined;
    /** A selector of elements in which nothing that is typed is reported, key presses included. */
    unread?: string;
    /** False turns the verbose events off; page errors are still reported. */
    verbose?: boolean;
    /** The page's version, sent with every report. */
    version?: string;
    endpoint?: string;
}
/** Reads the element's labels, or else its visible text. */
export declare function describeElement(element: Element): string | undefined;
export declare function createActivityClient(options?: ClientOptions): {
    pageView: (detail?: Detail) => void;
    report: (type: string, detail?: Detail) => void;
    reportSettled: (type: string, detail?: Detail, key?: string) => void;
    queue: (type: string, detail?: Detail) => void;
    sendWaiting: () => Promise<void>;
    watch: () => void;
};
export {};
