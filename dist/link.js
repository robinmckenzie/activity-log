#!/usr/bin/env node
// Makes the private activity page's link.
//
//   activity-link https://example.com http://localhost:5173
//
// The first run creates a token and adds it to .env.local as ACTIVITY_VIEW_TOKEN. Every run
// rewrites .env.activity-urls.txt with the page's address on each site given. Nothing secret is
// printed, and nothing is written unless Git ignores both files.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
const ENV = ".env.local";
const URLS = ".env.activity-urls.txt";
for (const file of [ENV, URLS]) {
    try {
        execFileSync("git", ["check-ignore", "-q", file], { stdio: "ignore" });
    }
    catch {
        console.error(`Git does not ignore ${file}. Add ".env.*" to .gitignore, then run this again.`);
        process.exit(1);
    }
}
const text = existsSync(ENV) ? readFileSync(ENV, "utf8") : "";
let entry = text.split(/\r?\n/).find((l) => l.startsWith("ACTIVITY_VIEW_TOKEN="));
if (!entry) {
    entry = `ACTIVITY_VIEW_TOKEN=${randomBytes(18).toString("base64url")}`;
    appendFileSync(ENV, `${text && !text.endsWith("\n") ? "\n" : ""}${entry}\n`);
}
const token = entry.slice("ACTIVITY_VIEW_TOKEN=".length).replace(/^["']|["']$/g, "");
const sites = process.argv.slice(2);
if (sites.length === 0)
    sites.push("http://localhost:5173");
const lines = ["Activity page - keep this to yourself.", ""];
for (const site of sites)
    lines.push(`${site.replace(/\/$/, "")}/activity/${token}`);
lines.push("", "Each shows its own environment: production on the live site, development locally.");
writeFileSync(URLS, `${lines.join("\n")}\n`);
console.log(`Wrote ${URLS}`);
