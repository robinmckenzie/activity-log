// Cleaning of free text, used by the page before sending and again by the server on receipt.

export const MAX_STACK = 2000;

/**
 * Error text without URL queries and fragments (which may hold keys), data: and blob: URLs, or
 * image file names. Line and column numbers at the end of a URL are kept.
 */
export function diagnosticText(value: unknown, max: number, multiline = false): string | undefined {
  if (typeof value !== "string") return undefined;
  const clean = value
    .replace(/\b(data|blob):[^\s)<>"']+/g, "$1:[removed]")
    .replace(/(?:https?:\/\/|file:\/\/\/|\/)[^\s)<>"']+/g, (url) => {
      const suffix = url.match(/:\d+(?::\d+)?$/)?.[0] ?? "";
      const base = url.split(/[?#]/)[0]!.replace(/(https?:\/\/)[^/@]+@/, "$1");
      return base.endsWith(suffix) ? base : base + suffix;
    })
    .replace(/[^\s"'`()<>/\\]+\.(?:jpe?g|png|gif|webp|avif|heic|heif)\b/gi, "[image]");
  const lines = multiline ? clean : clean.replace(/\s+/g, " ");
  return lines.trim().slice(0, max) || undefined;
}

/** Free text on one line, cut to `max` characters. */
export function line(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  return value.replace(/\s+/g, " ").trim().slice(0, max) || undefined;
}
