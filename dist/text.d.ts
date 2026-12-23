export declare const MAX_STACK = 2000;
/**
 * Error text without URL queries and fragments (which may hold keys), data: and blob: URLs, or
 * image file names. Line and column numbers at the end of a URL are kept.
 */
export declare function diagnosticText(value: unknown, max: number, multiline?: boolean): string | undefined;
/** Free text on one line, cut to `max` characters. */
export declare function line(value: unknown, max: number): string | undefined;
