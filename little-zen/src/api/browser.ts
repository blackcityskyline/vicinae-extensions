import { accessSync, constants, existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";

import { configRoot, windowsZenDirs } from "~/utils/platform-paths.ts";
import { parseIni, pickProfile, type ProfileEntry } from "~/utils/profile.ts";

const WINDOWS = process.platform === "win32";

/** The executable the browser installs, which is also what an error should tell the user to install. */
export const BINARY = WINDOWS ? "zen.exe" : "zen-browser";

const BINARIES = WINDOWS ? [BINARY] : [BINARY, "zen"];

function zenDir(): string {
  return join(configRoot(process.platform, process.env, homedir()), "zen");
}

function isExecutable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** Absolute path of an executable found on `PATH`, in `~/.local/bin`, or in an install directory. */
function findExecutable(names: readonly string[]): string | undefined {
  const dirs = [
    ...(process.env["PATH"] ?? "").split(delimiter),
    ...(WINDOWS ? windowsZenDirs(process.env, homedir()) : [join(homedir(), ".local", "bin")]),
  ];
  for (const name of names) {
    for (const dir of dirs) {
      const path = join(dir, name);
      if (dir !== "" && isExecutable(path)) return path;
    }
  }
  return undefined;
}

interface Zen {
  bin: string;
  /** The browser's config root, which holds `profiles.ini`. */
  dir: string;
}

export function findZen(): Zen | undefined {
  const bin = findExecutable(BINARIES);
  return bin === undefined ? undefined : { bin, dir: zenDir() };
}

function placesMtime(profileDir: string): number | undefined {
  try {
    return statSync(join(profileDir, "places.sqlite")).mtimeMs;
  } catch {
    return undefined;
  }
}

function profiles(dir: string): { ini: string; entries: ProfileEntry[]; dirs: Map<string, string> } {
  let ini = "";
  try {
    ini = readFileSync(join(dir, "profiles.ini"), "utf-8");
  } catch {
    ini = "";
  }

  const entries: ProfileEntry[] = [];
  const dirs = new Map<string, string>();
  for (const section of parseIni(ini)) {
    if (!section.name.startsWith("Profile")) continue;
    const path = section.values["Path"];
    if (path === undefined) continue;
    const profileDir = section.values["IsRelative"] === "0" ? path : join(dir, path);
    const mtimeMs = placesMtime(profileDir);
    if (mtimeMs === undefined) continue;
    entries.push({ path, placesMtimeMs: mtimeMs });
    dirs.set(path, profileDir);
  }
  if (entries.length > 0) return { ini, entries, dirs };

  // No usable entry in profiles.ini: any directory with a places.sqlite will do.
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return { ini, entries, dirs };
  }
  for (const name of names) {
    const profileDir = join(dir, name);
    const mtimeMs = placesMtime(profileDir);
    if (mtimeMs === undefined) continue;
    entries.push({ path: name, placesMtimeMs: mtimeMs });
    dirs.set(name, profileDir);
  }
  return { ini, entries, dirs };
}

export interface ZenProfile {
  /** The path `profiles.ini` writes. */
  name: string;
  /** Absolute directory holding `places.sqlite`. */
  dir: string;
}

/** The profile `zen-browser` opens a window in, and therefore the one to read suggestions from. */
export function currentProfile(dir: string): ZenProfile | undefined {
  const { ini, entries, dirs } = profiles(dir);
  const name = pickProfile(ini, entries);
  if (name === undefined) return undefined;
  return { name, dir: dirs.get(name) ?? join(dir, name) };
}

export function hasHistory(profileDir: string): boolean {
  return existsSync(join(profileDir, "places.sqlite"));
}
