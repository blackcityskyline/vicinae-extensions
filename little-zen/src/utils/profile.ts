interface IniSection {
  name: string;
  values: Record<string, string>;
}

/** Firefox's `profiles.ini`: `[Section]` headers and `Key=Value` lines. */
export function parseIni(text: string): IniSection[] {
  const sections: IniSection[] = [];
  let current: IniSection | undefined;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "" || line.startsWith(";") || line.startsWith("#")) continue;
    const header = /^\[(.+)\]$/.exec(line);
    if (header) {
      current = { name: header[1]!, values: {} };
      sections.push(current);
      continue;
    }
    const equals = line.indexOf("=");
    if (equals === -1 || !current) continue;
    current.values[line.slice(0, equals).trim()] = line.slice(equals + 1).trim();
  }
  return sections;
}

export interface ProfileEntry {
  /** The path as `profiles.ini` writes it. */
  path: string;
  /** Last write to that profile's `places.sqlite`. */
  placesMtimeMs: number;
}

/**
 * The profile `zen-browser` opens a window in, which is also the one worth
 * reading suggestions from: the install's `Default`, then the profile marked
 * `Default=1`, then the most recently used history.
 */
export function pickProfile(ini: string, profiles: readonly ProfileEntry[]): string | undefined {
  if (profiles.length === 0) return undefined;
  const sections = parseIni(ini);
  const paths = new Set(profiles.map((entry) => entry.path));

  const installDefault = sections.find((section) => section.name.startsWith("Install"))?.values["Default"];
  if (installDefault !== undefined && paths.has(installDefault)) return installDefault;

  const marked = sections.find(
    (section) => section.name.startsWith("Profile") && section.values["Default"] === "1",
  )?.values["Path"];
  if (marked !== undefined && paths.has(marked)) return marked;

  const newest = [...profiles].sort((a, b) => b.placesMtimeMs - a.placesMtimeMs)[0];
  return newest?.path;
}
