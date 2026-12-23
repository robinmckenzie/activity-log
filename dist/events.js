// The events every site has. A site adds its own, with their validation and labels.
import { diagnosticText, line, MAX_STACK } from "./text.js";
export const BUILT_IN = {
    page_view: { label: "Page view" },
    page_error: {
        label: "Page error",
        level: "error",
        parse: (b) => {
            const message = diagnosticText(b.message, 200);
            if (!message)
                return undefined;
            return {
                message,
                source: diagnosticText(b.source, 160),
                stack: diagnosticText(b.stack, MAX_STACK, true),
            };
        },
        describe: (e) => `${e.message}${e.source ? ` (${e.source})` : ""}${e.agent ? `; user agent: ${e.agent}` : ""}`,
    },
    click: {
        label: "Click",
        level: "verbose",
        parse: (b) => {
            const target = line(b.target, 80);
            return target ? { target } : undefined;
        },
        describe: (e) => String(e.target ?? ""),
    },
    key_press: {
        label: "Key press",
        level: "verbose",
        parse: (b) => {
            const key = line(b.key, 24);
            return key ? { key, target: line(b.target, 80) } : undefined;
        },
        describe: (e) => `${e.key}${e.target ? ` in ${e.target}` : ""}`,
    },
    scrolled: {
        label: "Scrolled",
        level: "verbose",
        parse: (b) => {
            const panel = line(b.panel, 40);
            const percent = b.percent;
            const ok = panel && Number.isInteger(percent) && percent >= 0 && percent <= 100;
            return ok ? { panel, percent } : undefined;
        },
        describe: (e) => `${e.panel}, ${e.percent}% down`,
    },
    tab_hidden: { label: "Tab hidden", level: "verbose" },
    tab_shown: { label: "Tab shown", level: "verbose" },
};
