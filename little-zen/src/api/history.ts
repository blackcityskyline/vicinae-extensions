import { execFile } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { environment } from "@vicinae/api";

import type { Blocklist } from "~/utils/blocklist.ts";
import { imageExtension } from "~/utils/favicon.ts";
import { faviconSql, searchSql, type HistoryRow } from "~/utils/history-sql.ts";

const exec = promisify(execFile);

export interface HistoryItem {
  url: string;
  title: string;
  favicon?: string;
}

const SNAPSHOT = join(tmpdir(), "little-zen-places.sqlite");
const FAVICON_SNAPSHOT = join(tmpdir(), "little-zen-favicons.sqlite");

/** Formats `imageExtension` knows, in the order a cached icon is looked for. */
const ICON_EXTENSIONS = ["png", "svg", "ico", "jpg", "gif", "webp"] as const;

const faviconDir = (): string => join(environment.supportPath, "favicons");

/** Path of an icon written by an earlier query, if any. */
function cachedFavicon(key: string): string | undefined {
  const dir = faviconDir();
  for (const extension of ICON_EXTENSIONS) {
    const path = join(dir, `${key}.${extension}`);
    if (existsSync(path)) return path;
  }
  return undefined;
}

/**
 * The browser keeps its databases open, so query copies. The `-wal` file holds
 * the visits since the last checkpoint, so it has to come along or suggestions
 * miss the last few minutes.
 */
function copyDatabase(source: string, destination: string): void {
  copyFileSync(source, destination);
  for (const suffix of ["-wal", "-shm"]) {
    // A sidecar left by the previous snapshot must not be replayed against a
    // different database.
    rmSync(`${destination}${suffix}`, { force: true });
    try {
      copyFileSync(`${source}${suffix}`, `${destination}${suffix}`);
    } catch {
      // Not every database has one, and a missing one is not an error.
    }
  }
}

function snapshot(profileDir: string): { places: string; favicons?: string } {
  copyDatabase(join(profileDir, "places.sqlite"), SNAPSHOT);
  try {
    copyDatabase(join(profileDir, "favicons.sqlite"), FAVICON_SNAPSHOT);
    return { places: SNAPSHOT, favicons: FAVICON_SNAPSHOT };
  } catch {
    return { places: SNAPSHOT };
  }
}

async function sqlite<T>(database: string, sql: string, attach?: string): Promise<T[]> {
  const args = attach ? ["-cmd", `ATTACH '${attach.replace(/'/g, "''")}' AS f`, "-json", database, sql] : ["-json", database, sql];
  let stdout: string;
  try {
    ({ stdout } = await exec("sqlite3", args, { maxBuffer: 16 * 1024 * 1024 }));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      throw new Error("sqlite3 is not installed. Install it to read browser history.");
    }
    throw error;
  }
  return stdout.trim() === "" ? [] : (JSON.parse(stdout) as T[]);
}

/** Writes the favicons this result set needs into the support directory, and returns the paths that exist. */
async function cacheFavicons(database: string, rows: readonly HistoryRow[]): Promise<Map<string, string>> {
  const icons = new Map<string, string>();
  const missing: string[] = [];
  for (const key of new Set(rows.map((row) => row.bitmap).filter((key): key is string => !!key))) {
    const path = cachedFavicon(key);
    if (path) {
      icons.set(key, path);
    } else {
      missing.push(key);
    }
  }
  const ids = missing.map((key) => Number.parseInt(key, 10)).filter((id) => Number.isFinite(id));
  if (ids.length === 0) return icons;

  const dir = faviconDir();
  mkdirSync(dir, { recursive: true });
  const images = await sqlite<{ key: string; data: string }>(database, faviconSql(ids), FAVICON_SNAPSHOT);
  for (const { key, data } of images) {
    const bytes = Buffer.from(data, "hex");
    const extension = imageExtension(bytes);
    if (extension === undefined) continue;
    const path = join(dir, `${key}.${extension}`);
    writeFileSync(path, bytes);
    icons.set(key, path);
  }
  return icons;
}

/** Suggestions for `query`, best match first, already filtered against the blocklist. */
export async function searchHistory(
  profileDir: string,
  query: string,
  blocklist: Blocklist,
): Promise<HistoryItem[]> {
  const words = query.trim().split(/\s+/).filter(Boolean);
  const { places, favicons } = snapshot(profileDir);

  let rows: HistoryRow[];
  if (favicons) {
    try {
      rows = await sqlite<HistoryRow>(places, searchSql(words, blocklist, true), favicons);
    } catch {
      // A malformed or older Favicons database must not cost the user suggestions.
      rows = await sqlite<HistoryRow>(places, searchSql(words, blocklist, false));
    }
  } else {
    rows = await sqlite<HistoryRow>(places, searchSql(words, blocklist, false));
  }

  let icons = new Map<string, string>();
  try {
    icons = await cacheFavicons(places, rows);
  } catch {
    // Suggestions without icons are still usable.
  }

  return rows.map((row) => ({
    url: row.url,
    title: row.title ?? row.url,
    favicon: row.bitmap ? icons.get(row.bitmap) : undefined,
  }));
}
