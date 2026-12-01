export type SourceTag = "local" | "remote" | "github";

/**
 * How a source is read: scanned as a directory, fetched as an index, cloned, or
 * asked about over GitHub's API without a checkout.
 */
export type SourceKind = "local" | "index" | "git" | "github";

/** One source that could not be read; the others still load. */
export type SourceFailure = {
  source: string;
  message: string;
};

export type SourcesResult = {
  entries: PackageEntry[];
  failures: SourceFailure[];
};

export type CommandEntry = {
  title: string;
  description?: string;
};

export type PackageEntry = {
  /** the manifest `name`, which becomes the directory under `extensions/` */
  id: string;
  title: string;
  description: string;
  author?: string;
  /** absolute path for a local bundle, absolute URL for a remote one */
  icon?: string;
  categories: string[];
  platforms: string[];
  commands: CommandEntry[];
  /** only a remote index has a download count */
  downloads?: number;
  avatar?: string;
  readme?: string;
  sourceUrl?: string;
  source: SourceTag;
  /** local bundle directory, a GitHub directory URL, or a remote archive URL */
  origin: string;
  /** the source this row was read from, as the user wrote it */
  repository?: string;
  installed: boolean;
};

export type Bundle = {
  dir: string;
  icon?: string;
};

const HTTP = /^https?:\/\//i;
const GIT_URL = /^(?:git@|ssh:\/\/|file:\/\/)/i;
const GIT_HOST =
  /^https?:\/\/(?:[^/@\s]+@)?(?:www\.)?(?:github\.com|gitlab\.com|codeberg\.org|bitbucket\.org)(?::\d+)?\//i;

/**
 * A Git repository is cloned, everything else over http is an `index.json`.
 * Hosted repositories are named because `github.com/u/r` does not serve the
 * file itself, and `.git`/`git@` covers any other host without special cases.
 */
function isGitSource(source: string): boolean {
  const trimmed = source.trim();
  return (
    GIT_URL.test(trimmed) ||
    GIT_HOST.test(trimmed) ||
    /\.git$/.test(trimmed.replace(/\/+$/, ""))
  );
}

/**
 * A GitHub repository is read over the API instead of cloned, so browsing a
 * store does not copy it to disk. The URL may name a branch and a directory:
 * `github.com/you/store/tree/main/extensions`.
 */
export type GithubSource = {
  owner: string;
  repo: string;
  /** the branch or tag in the URL; `HEAD` when it names none */
  ref: string;
  /** the directory inside the repository, without a leading or trailing slash */
  path: string;
};

export function githubSource(source: string): GithubSource | undefined {
  let url: URL;
  try {
    url = new URL(source.trim());
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
  if (!/^(?:www\.)?github\.com$/i.test(url.hostname)) return undefined;

  const [owner, repo, view, ref, ...rest] = url.pathname.split("/").filter(Boolean);
  if (!owner || !repo) return undefined;
  if (!/^[A-Za-z0-9._-]+$/.test(owner) || !/^[A-Za-z0-9._-]+$/.test(repo)) return undefined;
  // `you/store.git` is a clone URL, not a page of the repository.
  if (repo.endsWith(".git")) return undefined;
  if (view !== undefined && (view !== "tree" || !ref)) return undefined;

  return { owner, repo, ref: ref ?? "HEAD", path: rest.join("/") };
}

/** The whole tree in one API call; its manifests are then fetched one by one. */
export function githubTreeUrl(github: GithubSource): string {
  return `https://api.github.com/repos/${github.owner}/${github.repo}/git/trees/${github.ref}?recursive=1`;
}

export function githubRawUrl(github: GithubSource, path: string): string {
  return `https://raw.githubusercontent.com/${github.owner}/${github.repo}/${github.ref}/${path}`;
}

/** What an entry's `origin` is for a GitHub source: the page of its directory. */
export function githubDirUrl(github: GithubSource, dir: string): string {
  const suffix = dir ? `/${dir}` : "";
  return `https://github.com/${github.owner}/${github.repo}/tree/${github.ref}${suffix}`;
}

/**
 * A package is a `package.json` in the source directory itself or one level
 * below it, the rule a local folder follows. Paths are repository-relative.
 */
export function packageDirs(blobs: Set<string>, base: string): string[] {
  const dirs: string[] = [];
  if (blobs.has(base ? `${base}/package.json` : "package.json")) dirs.push(base);

  const prefix = base ? `${base}/` : "";
  const suffix = "/package.json";
  for (const path of blobs) {
    if (!path.startsWith(prefix) || !path.endsWith(suffix)) continue;
    const dir = path.slice(prefix.length, -suffix.length);
    if (dir.length === 0 || dir.includes("/")) continue;
    dirs.push(`${prefix}${dir}`);
  }
  return dirs.sort();
}

/** The manifest names `icon.png`, the bundle keeps it under `assets/`. */
export function treeIcon(icon: unknown, dir: string, blobs: Set<string>): string | undefined {
  if (typeof icon !== "string" || icon.length === 0) return undefined;
  const prefix = dir ? `${dir}/` : "";
  for (const candidate of [`${prefix}assets/${icon}`, `${prefix}${icon}`]) {
    if (blobs.has(candidate)) return candidate;
  }
  return undefined;
}

export function sourceKind(source: string): SourceKind {
  const trimmed = source.trim();
  if (!HTTP.test(trimmed) && !GIT_URL.test(trimmed)) return "local";
  if (githubSource(trimmed)) return "github";
  return isGitSource(trimmed) ? "git" : "index";
}

const KIND_LABELS: Record<SourceKind, string> = {
  local: "Local folder",
  index: "Index URL",
  git: "Git repository",
  github: "GitHub repository",
};

export function sourceKindLabel(source: string): string {
  return KIND_LABELS[sourceKind(source)];
}

/**
 * The preference is always the first source; the ones added from the store
 * follow. A duplicate wins for the earlier source, and a blank entry is not a
 * source at all.
 */
export function allSources(preference: string, added: string[]): string[] {
  const seen = new Set<string>();
  const sources: string[] = [];
  for (const raw of [preference, ...added]) {
    const source = raw.trim();
    if (source.length === 0 || seen.has(source)) continue;
    seen.add(source);
    sources.push(source);
  }
  return sources;
}

/**
 * Two repositories can list the same extension; there is one row per manifest
 * `name`, and the earlier source provides it, because that one is the
 * preference.
 */
export function mergeEntries(entries: PackageEntry[]): PackageEntry[] {
  const seen = new Set<string>();
  const merged: PackageEntry[] = [];
  for (const entry of entries) {
    if (seen.has(entry.id)) continue;
    seen.add(entry.id);
    merged.push(entry);
  }
  return merged.sort((a, b) => a.title.localeCompare(b.title));
}

/**
 * Accepts the index itself or the directory serving it: `…/repo`,
 * `…/repo/` and `…/repo/index.json` all resolve to the same file.
 */
export function indexUrl(source: string): string {
  const url = new URL(source.trim());
  if (!url.pathname.endsWith(".json")) {
    if (!url.pathname.endsWith("/")) url.pathname += "/";
    url.pathname += "index.json";
  }
  return url.toString();
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    : [];
}

/** The manifest and the index describe commands the same way: a title, maybe a description. */
function commands(value: unknown): CommandEntry[] {
  if (!Array.isArray(value)) return [];
  const entries: CommandEntry[] = [];
  for (const item of value) {
    const command = item as Record<string, unknown> | null;
    const title = text(command?.title);
    if (title) entries.push({ title, description: text(command?.description) });
  }
  return entries;
}

function url(value: unknown, from: string): string | undefined {
  const raw = text(value);
  return raw ? new URL(raw, from).toString() : undefined;
}

/**
 * The remote repository format, measured against nothing upstream: it exists
 * only for this extension, so it carries whatever the detail page displays.
 */
export function parseIndex(raw: string, from: string): PackageEntry[] {
  const data = JSON.parse(raw) as { extensions?: unknown };
  if (!Array.isArray(data.extensions)) {
    throw new Error("index.json has no extensions array");
  }

  const entries: PackageEntry[] = [];
  for (const item of data.extensions) {
    const entry = item as Record<string, unknown>;
    const id = text(entry.name);
    const title = text(entry.title);
    const description = text(entry.description);
    const archive = text(entry.archive);
    // A row without an archive cannot be installed; it is not shown at all.
    if (!id || !title || !description || !archive) continue;

    entries.push({
      id,
      title,
      description,
      author: text(entry.author),
      icon: url(entry.icon, from),
      categories: strings(entry.categories),
      platforms: strings(entry.platforms),
      commands: commands(entry.commands),
      downloads: typeof entry.downloads === "number" ? entry.downloads : undefined,
      avatar: url(entry.avatar, from),
      readme: url(entry.readme, from),
      sourceUrl: url(entry.source, from),
      source: "remote",
      origin: new URL(archive, from).toString(),
      installed: false,
    });
  }

  return entries;
}

/**
 * A local bundle is what `vici build` leaves in `extensions/`: `package.json`
 * plus compiled entrypoints. Nothing warns about a malformed one, so a package
 * that cannot be named and described is skipped by the caller.
 */
export function manifestEntry(
  manifest: unknown,
  bundle: Bundle,
  installed: boolean,
): PackageEntry | undefined {
  const data = manifest as Record<string, unknown> | null;
  const id = text(data?.name);
  const title = text(data?.title);
  const description = text(data?.description);

  if (!id || !title || !description) return undefined;

  return {
    id,
    title,
    description,
    author: text(data?.author),
    icon: bundle.icon,
    categories: strings(data?.categories),
    platforms: strings(data?.platforms),
    commands: commands(data?.commands),
    source: "local",
    origin: bundle.dir,
    installed,
  };
}

/**
 * The id becomes a directory name under `extensions/`, so an index that says
 * `../../.config` must not be able to write outside it. The manifest names are
 * slugs; anything else is refused before the filesystem sees it.
 */
export function isSafeId(id: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id);
}

/** `~` in a preference is the user's home; the shell is not there to expand it. */
export function expandHome(source: string, home: string): string {
  const trimmed = source.trim();
  return trimmed === "~" || trimmed.startsWith("~/") ? home + trimmed.slice(1) : trimmed;
}
