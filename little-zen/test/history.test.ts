import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { searchSql, type HistoryRow } from "../src/utils/history-sql.ts";

// The query is checked against a real SQLite database shaped like Firefox's,
// not against the string it happens to build: ordering, the hidden and
// blocklist filters and the LIKE escaping only mean anything to the engine.
const dir = mkdtempSync(join(tmpdir(), "little-zen-test-"));
const places = join(dir, "places.sqlite");
const favicons = join(dir, "favicons.sqlite");

/** Firefox stores visit dates in microseconds since the epoch. */
const now = Date.now() * 1000;
const daysAgo = (days: number): number => now - days * 86_400_000_000;

// id, url, title, visit_count, hidden, frecency, last_visit_date
const pages = [
  [1, "https://old.example.com/", "Old page", 50, 0, 2000, daysAgo(400)],
  [2, "https://fresh.example.com/", "Fresh page", 1, 0, 10, now],
  [3, "https://github.com/raycast/extensions", "Raycast extensions", 30, 0, 3000, now],
  [4, "https://hidden.example.com/", "Hidden page", 99, 1, 99_999, now],
  [5, "https://blocked.example.com/", "Blocked page", 99, 0, 9000, now],
  [6, "https://other.example.com/100%-real", "Percent 100% real", 1, 0, 20, now],
  [7, "https://other.example.com/100xxxreal", "Wildcard decoy", 1, 0, 20, now],
  [8, "https://bookmark.example.com/", "Never visited", 0, 0, 9000, now],
  [9, "https://other.example.com/fresh", "Fresh in the title", 5, 0, 500, now],
  [10, "https://width.example.com/", "Wide icon", 1, 0, 30, now],
];

execFileSync("sqlite3", [places], {
  input: [
    "CREATE TABLE moz_places (id INTEGER PRIMARY KEY, url TEXT, title TEXT, visit_count INTEGER, hidden INTEGER, frecency INTEGER, last_visit_date INTEGER);",
    ...pages.map(
      ([id, url, title, visits, hidden, frecency, time]) =>
        `INSERT INTO moz_places VALUES (${id}, '${url}', '${title}', ${visits}, ${hidden}, ${frecency}, ${time});`,
    ),
  ].join("\n"),
});

execFileSync("sqlite3", [favicons], {
  input: [
    "CREATE TABLE moz_icons (id INTEGER PRIMARY KEY, width INTEGER, data BLOB);",
    "CREATE TABLE moz_pages_w_icons (id INTEGER PRIMARY KEY, page_url TEXT);",
    "CREATE TABLE moz_icons_to_pages (page_id INTEGER, icon_id INTEGER);",
    "INSERT INTO moz_icons VALUES (42, 32, X'89504E470D0A1A0A');",
    "INSERT INTO moz_icons VALUES (43, 65535, X'3C7376673E');",
    "INSERT INTO moz_icons VALUES (44, 99999, NULL);",
    "INSERT INTO moz_pages_w_icons VALUES (1, 'https://github.com/raycast/extensions');",
    "INSERT INTO moz_icons_to_pages VALUES (1, 42);",
    "INSERT INTO moz_pages_w_icons VALUES (2, 'https://width.example.com/');",
    "INSERT INTO moz_icons_to_pages VALUES (2, 43);",
    "INSERT INTO moz_icons_to_pages VALUES (2, 44);",
  ].join("\n"),
});

function run(sql: string, attach?: string): HistoryRow[] {
  const args = attach ? ["-cmd", `ATTACH '${attach}' AS f`, "-json", places, sql] : ["-json", places, sql];
  const stdout = execFileSync("sqlite3", args, { encoding: "utf-8" });
  return stdout.trim() === "" ? [] : (JSON.parse(stdout) as HistoryRow[]);
}

const blocklist = { urls: ["https://blocked.example.com/"], hosts: [] };
const search = (words: string[], withFavicons = false): HistoryRow[] =>
  run(searchSql(words, blocklist, withFavicons), withFavicons ? favicons : undefined);

let passed = 0;
let failed = 0;

function check(name: string, body: () => void): void {
  try {
    body();
    passed += 1;
    console.log(`ok   ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`FAIL ${name}`);
    console.log(`     ${(error as Error).message.split("\n").slice(0, 8).join("\n     ")}`);
  }
}

check("every word must match somewhere", () => {
  assert.deepEqual(
    search(["raycast"]).map((row) => row.url),
    ["https://github.com/raycast/extensions"],
  );
  assert.deepEqual(search(["raycast", "missing"]), []);
});

check("a query with no words lists the most useful pages first", () => {
  const found = search([]).map((row) => row.url);
  assert.equal(found[0], "https://github.com/raycast/extensions");
  assert.ok(found.includes("https://fresh.example.com/"));
});

check("hidden rows are never returned", () => {
  assert.ok(!search([]).some((row) => row.url.includes("hidden.example.com")));
  assert.deepEqual(search(["hidden"]), []);
});

check("a place with no visits is not history", () => {
  assert.ok(!search([]).some((row) => row.url.includes("bookmark.example.com")));
});

check("blocklisted URLs are never returned", () => {
  assert.ok(!search(["blocked"]).some((row) => row.url.includes("blocked.example.com")));
  assert.deepEqual(search(["blocked"]), []);
});

check("a hidden site hides its pages through the query too", () => {
  const sql = searchSql(["other"], { urls: [], hosts: ["other.example.com"] }, false);
  assert.deepEqual(run(sql), []);
});

check("a page whose URL starts with the query beats a higher frecency", () => {
  const found = search(["fresh"]).map((row) => row.url);
  assert.equal(found[0], "https://fresh.example.com/");
  assert.ok(found.includes("https://other.example.com/fresh"));
});

check("a wildcard in the query is a literal, not a wildcard", () => {
  assert.deepEqual(
    search(["100%-real"]).map((row) => row.url),
    ["https://other.example.com/100%-real"],
  );
  assert.equal(search(["100%-real"]).some((row) => row.url.includes("decoy")), false);
});

check("the favicon of a page comes back with it", () => {
  const [row] = search(["raycast"], true);
  assert.equal(row?.bitmap, "42");
});

check("the widest icon wins, and one without data is skipped", () => {
  const [row] = search(["width.example.com"], true);
  assert.equal(row?.bitmap, "43");
});

check("without a Favicons database the row still has the same shape", () => {
  const [row] = search(["raycast"]);
  assert.equal(row?.bitmap, null);
  assert.equal(row?.url, "https://github.com/raycast/extensions");
});

rmSync(dir, { recursive: true, force: true });

console.log(failed === 0 ? `\nall ${passed} checks passed` : `\n${failed} check(s) failed`);
process.exit(failed === 0 ? 0 : 1);
