import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";
import {
  expandHome,
  githubDirUrl,
  githubRawUrl,
  githubSource,
  githubTreeUrl,
  indexUrl,
  mergeEntries,
  packageDirs,
  sourceKind,
  treeIcon,
  isSafeId,
  manifestEntry,
  parseIndex,
  type PackageEntry,
  type SourceFailure,
  type SourcesResult,
} from "../utils/repository";

const execFileAsync = promisify(execFile);

/**
 * Vicinae's own data directory: `Omnicast::dataDir` in C++,
 * `dataDir` in `@vicinae/api`, so `vici build` and the launcher agree on where
 * an extension lives. Windows keeps it under `%LOCALAPPDATA%`, macOS under the
 * same `~/.local/share` a Linux XDG default uses.
 */
function dataDir(): string {
  if (process.platform === "win32") {
    const local = process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local");
    return join(local, "vicinae", "data");
  }
  if (process.platform === "darwin") return join(homedir(), ".local", "share", "vicinae");
  const dataHome = process.env.XDG_DATA_HOME || join(homedir(), ".local", "share");
  return join(dataHome, "vicinae");
}

/** Where Vicinae looks for user-installed extensions (`Omnicast::dataSearchPaths`). */
export function extensionsDir(): string {
  return join(dataDir(), "extensions");
}

export function supportDir(): string {
  return join(dataDir(), "support");
}

export async function installedIds(): Promise<Set<string>> {
  try {
    const children = await fs.readdir(extensionsDir(), { withFileTypes: true });
    return new Set(
      children
        .filter((child) => child.isDirectory() && !child.name.startsWith("."))
        .map((child) => child.name),
    );
  } catch {
    return new Set();
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await fs.access(path);
    return true;
  } catch {
    return false;
  }
}

/** The manifest names `icon.png`, the bundle keeps it under `assets/`. */
async function bundleIcon(dir: string, icon: unknown): Promise<string | undefined> {
  if (typeof icon !== "string" || icon.length === 0) return undefined;
  for (const candidate of [join(dir, "assets", icon), join(dir, icon)]) {
    try {
      await fs.access(candidate);
      return candidate;
    } catch {
      // try the next location
    }
  }
  return undefined;
}

async function loadLocalRepository(
  source: string,
  installed: Set<string>,
): Promise<PackageEntry[]> {
  const dir = expandHome(source, homedir());
  const children = await fs.readdir(dir, { withFileTypes: true });
  const entries: PackageEntry[] = [];

  for (const child of children) {
    if (!child.isDirectory() || child.name.startsWith(".")) continue;

    const bundle = join(dir, child.name);
    try {
      const manifest = JSON.parse(await fs.readFile(join(bundle, "package.json"), "utf8"));
      const entry = manifestEntry(
        manifest,
        { dir: bundle, icon: await bundleIcon(bundle, manifest.icon) },
        installed.has(String(manifest.name)),
      );
      if (entry) entries.push({ ...entry, repository: source });
    } catch (error) {
      console.warn(`custom-store: ${basename(bundle)} is not a built extension:`, error);
    }
  }

  return entries;
}

async function loadIndexRepository(
  source: string,
  installed: Set<string>,
): Promise<PackageEntry[]> {
  const url = indexUrl(source);
  const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);

  return parseIndex(await response.text(), url).map((entry) => ({
    ...entry,
    repository: source,
    installed: installed.has(entry.id),
  }));
}

/** Runs at most `limit` calls at once; the order of the results is the input's. */
async function mapLimit<T, R>(
  items: T[],
  limit: number,
  run: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await run(items[index] as T);
    }
  });
  await Promise.all(workers);
  return results;
}

const GITHUB_HEADERS = {
  Accept: "application/vnd.github+json",
  "User-Agent": "vicinae-custom-store",
};

function githubReadError(response: Response, url: string): Error {
  if (response.status === 403 || response.status === 429) {
    return new Error(
      `${url} answered ${response.status}: GitHub allows 60 anonymous API calls an hour, retry later`,
    );
  }
  if (response.status === 404) {
    return new Error(
      `${url} answered 404: the repository, branch or directory is missing, or it is private`,
    );
  }
  return new Error(`${url} answered ${response.status}`);
}

/**
 * One anonymous API call reads the whole tree; nothing is checked out. Each
 * manifest and icon then comes from raw.githubusercontent.com, which is not
 * part of the API quota. Eight at a time keeps a store of a hundred packages
 * off the CDN's back.
 */
async function loadGithubRepository(
  source: string,
  installed: Set<string>,
): Promise<PackageEntry[]> {
  const github = githubSource(source);
  if (!github) throw new Error(`${source} is not a GitHub repository URL`);

  const treeUrl = githubTreeUrl(github);
  const response = await fetch(treeUrl, {
    headers: GITHUB_HEADERS,
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw githubReadError(response, treeUrl);

  const tree = (await response.json()) as {
    tree?: { path?: unknown; type?: unknown }[];
    truncated?: unknown;
  };
  if (!Array.isArray(tree.tree)) throw new Error(`${treeUrl} has no tree array`);
  if (tree.truncated === true) {
    console.warn("custom-store: GitHub truncated the tree, some packages may be missing");
  }

  const blobs = new Set(
    tree.tree
      .filter((item) => item.type === "blob" && typeof item.path === "string")
      .map((item) => item.path as string),
  );

  const dirs = packageDirs(blobs, github.path);
  const entries = await mapLimit(dirs, 8, async (dir): Promise<PackageEntry | undefined> => {
    const url = githubRawUrl(github, dir ? `${dir}/package.json` : "package.json");
    try {
      const manifestResponse = await fetch(url, { signal: AbortSignal.timeout(20_000) });
      if (!manifestResponse.ok) throw new Error(`${url} answered ${manifestResponse.status}`);
      const manifest = JSON.parse(await manifestResponse.text());
      const icon = treeIcon((manifest as { icon?: unknown } | null)?.icon, dir, blobs);
      const entry = manifestEntry(
        manifest,
        { dir, icon: icon ? githubRawUrl(github, icon) : undefined },
        false,
      );
      if (!entry) return undefined;
      return {
        ...entry,
        source: "github" as const,
        origin: githubDirUrl(github, dir),
        repository: source,
        installed: installed.has(entry.id),
      };
    } catch (error) {
      console.warn(`custom-store: ${dir || "the repository root"} is not a package:`, error);
      return undefined;
    }
  });

  return entries.filter((entry): entry is PackageEntry => entry !== undefined);
}

async function readManifest(dir: string): Promise<Record<string, unknown> | undefined> {
  try {
    return JSON.parse(await fs.readFile(join(dir, "package.json"), "utf8"));
  } catch {
    return undefined;
  }
}

/**
 * A built bundle has the compiled entrypoint of every command next to the
 * manifest. An extension project has the manifest and `src/`, nothing to run.
 */
async function isBuiltBundle(dir: string): Promise<boolean> {
  const manifest = await readManifest(dir);
  const commands = (manifest as { commands?: unknown } | undefined)?.commands;
  if (!Array.isArray(commands) || commands.length === 0) return false;

  for (const command of commands) {
    const name = (command as { name?: unknown } | null)?.name;
    if (typeof name !== "string") return false;
    if (!(await exists(join(dir, `${name}.js`)))) return false;
  }
  return true;
}

async function isBundle(dir: string): Promise<boolean> {
  try {
    return (await fs.stat(join(dir, "package.json"))).isFile();
  } catch {
    return false;
  }
}

function cacheRoot(): string {
  const cacheHome = process.env.XDG_CACHE_HOME || join(homedir(), ".cache");
  return join(cacheHome, "custom-store");
}

/** `~/.cache/custom-store/<hash>`: one shallow clone per repository URL. */
function checkoutDir(source: string): string {
  const key = createHash("sha1").update(source.trim()).digest("hex").slice(0, 12);
  return join(cacheRoot(), key);
}

/** The tail of a failed command is where the reason is; the rest is progress. */
function failureText(error: unknown, keep = 3): string {
  const failure = error as { stderr?: unknown; stdout?: unknown; message?: unknown } | null;
  const text =
    typeof failure?.stderr === "string" && failure.stderr.trim().length > 0
      ? failure.stderr
      : typeof failure?.stdout === "string" && failure.stdout.trim().length > 0
        ? failure.stdout
        : String(failure?.message ?? error);
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  return lines.slice(-keep).join(" | ");
}

const BUILD_TIMEOUT = 300_000;

function run(command: string, args: string[], cwd: string, timeout: number) {
  return execFileAsync(command, args, {
    cwd,
    timeout,
    maxBuffer: 16 * 1024 * 1024,
    // npm on Windows is a `.cmd` shim, and Node refuses to spawn one without a
    // shell; the arguments here are fixed flags, never user input.
    shell: process.platform === "win32",
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  }).catch((error: unknown) => {
    throw new Error(`${command} ${args.join(" ")} failed: ${failureText(error)}`);
  });
}

function git(args: string[], timeout: number) {
  return execFileAsync("git", args, {
    timeout,
    // A private repository must fail instead of waiting for a password nobody
    // can type: the launcher has no terminal attached.
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
}

/**
 * A repository is cloned once and read from the cache on every later launch;
 * only Refresh pulls. Nothing here runs on a timer: an idle launcher makes no
 * network calls and keeps no process.
 */
async function checkout(
  source: string,
  refresh: boolean,
): Promise<{ dir: string; failure?: string }> {
  const dir = checkoutDir(source);

  if (!(await exists(join(dir, ".git")))) {
    await fs.mkdir(dirname(dir), { recursive: true });
    await fs.rm(dir, { recursive: true, force: true });
    try {
      await git(["clone", "--depth", "1", "--quiet", source.trim(), dir], 180_000);
    } catch (error) {
      await fs.rm(dir, { recursive: true, force: true });
      throw new Error(`git clone failed: ${failureText(error)}`);
    }
    return { dir };
  }

  if (!refresh) return { dir };

  try {
    // The clone is a read-only cache, so its tree is replaced, not merged. A
    // pull refuses when the cache is dirty — an `npm install` in it rewrites a
    // lockfile — and `--ff-only` refuses when the upstream branch was rebased.
    // Neither is a reason to keep listing an old checkout.
    await git(["-C", dir, "fetch", "--depth", "1", "--quiet", "origin", "HEAD"], 120_000);
    await git(["-C", dir, "reset", "--hard", "--quiet", "FETCH_HEAD"], 60_000);
    return { dir };
  } catch (error) {
    // The stale clone still lists what it listed the last time; the failure is
    // worth saying out loud, but it should not empty the store.
    return { dir, failure: `Refresh failed, showing the cached copy: ${failureText(error)}` };
  }
}

type SourceRead = {
  entries: PackageEntry[];
  failure?: string;
};

async function readSource(
  source: string,
  installed: Set<string>,
  refresh: boolean,
): Promise<SourceRead> {
  const kind = sourceKind(source);

  if (kind === "index") {
    return { entries: await loadIndexRepository(source, installed) };
  }

  if (kind === "github") {
    return { entries: await loadGithubRepository(source, installed) };
  }

  if (kind === "git") {
    const { dir, failure } = await checkout(source, refresh);
    const entries = await loadLocalRepository(dir, installed);
    return { entries: entries.map((entry) => ({ ...entry, repository: source })), failure };
  }

  return { entries: await loadLocalRepository(source, installed) };
}

/** Every source is read at once; one that fails does not hide the others. */
export async function loadSources(
  sources: string[],
  refresh = false,
): Promise<SourcesResult> {
  const installed = await installedIds();
  const unique = [
    ...new Set(sources.map((source) => source.trim()).filter((source) => source.length > 0)),
  ];
  const results = await Promise.allSettled(
    unique.map((source) => readSource(source, installed, refresh)),
  );

  const entries: PackageEntry[] = [];
  const failures: SourceFailure[] = [];

  results.forEach((result, index) => {
    const source = unique[index];
    if (source === undefined) return;

    if (result.status === "fulfilled") {
      entries.push(...result.value.entries);
      if (result.value.failure) failures.push({ source, message: result.value.failure });
      return;
    }
    failures.push({ source, message: failureText(result.reason) });
  });

  return { entries: mergeEntries(entries), failures };
}

/**
 * Everything lands through `.staging-<id>` and is renamed into place afterwards,
 * like `ExtensionRegistry::installFromZip`: a half-copied or half-extracted
 * package never becomes visible, because the registry rescans 100 ms after any
 * change in `extensions/`.
 */
async function stagingDir(id: string): Promise<string> {
  const staging = join(extensionsDir(), `.staging-${id}`);
  await fs.rm(staging, { recursive: true, force: true });
  return staging;
}

async function promote(staging: string, id: string): Promise<void> {
  const target = join(extensionsDir(), id);
  if (!(await isBundle(staging))) {
    await fs.rm(staging, { recursive: true, force: true });
    throw new Error("The package has no package.json at its root.");
  }
  await fs.rm(target, { recursive: true, force: true });
  await fs.rename(staging, target);
}

/** The archive holds one root folder; the registry strips that component too. */
async function archiveRoot(staging: string): Promise<string> {
  if (await isBundle(staging)) return staging;
  for (const child of await fs.readdir(staging, { withFileTypes: true })) {
    const dir = join(staging, child.name);
    if (child.isDirectory() && (await isBundle(dir))) return dir;
  }
  throw new Error("The archive has no package.json at its root.");
}

/** Windows ships bsdtar, which reads a zip; Info-ZIP is the name elsewhere. */
function unzipArgs(archive: string, staging: string): [string, string[]] {
  return process.platform === "win32"
    ? ["tar", ["-xf", archive, "-C", staging]]
    : ["unzip", ["-q", "-o", archive, "-d", staging]];
}

async function installArchive(url: string, id: string): Promise<void> {
  const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);

  const archive = join(tmpdir(), `custom-store-${id}.zip`);
  const staging = await stagingDir(id);
  try {
    await fs.writeFile(archive, Buffer.from(await response.arrayBuffer()));
    const [command, args] = unzipArgs(archive, staging);
    await execFileAsync(command, args, { timeout: 60_000 });
    await promote(await archiveRoot(staging), id);
  } finally {
    await fs.rm(archive, { force: true });
    await fs.rm(staging, { recursive: true, force: true });
  }
}

/**
 * A source tree is installed by building it the way its author says: the
 * package's own `build` script, which for a Vicinae extension is `vici build`
 * and writes the bundle into the extensions directory itself. Dependencies are
 * only fetched when the checkout has none. That executes the repository's code
 * and, with no `node_modules`, uses the network.
 */
async function buildProject(
  entry: PackageEntry,
  dir: string,
  report?: (message: string) => void,
): Promise<void> {
  if (!(await exists(join(dir, "node_modules")))) {
    report?.(`Installing dependencies of ${entry.title}`);
    await run("npm", ["install", "--no-audit", "--no-fund"], dir, BUILD_TIMEOUT);
  }

  report?.(`Building ${entry.title}`);
  await run("npm", ["run", "build"], dir, BUILD_TIMEOUT);

  const target = join(extensionsDir(), entry.id);
  if (!(await isBundle(target))) {
    throw new Error(
      `The build script of ${entry.title} ran but did not create ${target}. A Vicinae extension builds with \`vici build\`.`,
    );
  }
}

async function installFrom(
  entry: PackageEntry,
  dir: string,
  report?: (message: string) => void,
): Promise<void> {
  if (!(await isBuiltBundle(dir))) return buildProject(entry, dir, report);

  const staging = await stagingDir(entry.id);
  // A bundle cloned from a repository still carries its `.git` directory.
  await fs.cp(dir, staging, {
    recursive: true,
    filter: (path) => basename(path) !== ".git",
  });
  await promote(staging, entry.id);
}

/**
 * A GitHub install fetches one directory, not the store: a blobless, shallow
 * clone lands in a temporary directory, only the requested path is checked out,
 * and the whole clone is deleted once the extension is in place.
 */
async function githubCheckout(origin: string): Promise<{ root: string; dir: string }> {
  const github = githubSource(origin);
  if (!github) throw new Error(`"${origin}" is not a GitHub directory URL`);

  const root = await fs.mkdtemp(join(tmpdir(), "custom-store-github-"));
  const args = ["clone", "--depth", "1", "--filter=blob:none", "--quiet"];
  if (github.ref !== "HEAD") args.push("--branch", github.ref);
  if (github.path) args.push("--sparse");
  args.push(`https://github.com/${github.owner}/${github.repo}`, root);

  try {
    await git(args, 180_000);
    if (github.path) await git(["-C", root, "sparse-checkout", "set", github.path], 120_000);
  } catch (error) {
    await fs.rm(root, { recursive: true, force: true });
    throw new Error(`git clone failed: ${failureText(error)}`);
  }

  return { root, dir: github.path ? join(root, github.path) : root };
}

export async function installPackage(
  entry: PackageEntry,
  report?: (message: string) => void,
): Promise<void> {
  if (!isSafeId(entry.id)) throw new Error(`"${entry.id}" is not a usable extension id`);

  if (entry.source === "remote") return installArchive(entry.origin, entry.id);

  if (entry.source === "github") {
    const { root, dir } = await githubCheckout(entry.origin);
    try {
      await installFrom(entry, dir, report);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
    return;
  }

  await installFrom(entry, entry.origin, report);
}

/** What `ExtensionRegistry::uninstall` removes, minus its private storage. */
export async function removeExtension(id: string): Promise<void> {
  if (!isSafeId(id)) throw new Error(`"${id}" is not a usable extension id`);
  await fs.rm(join(extensionsDir(), id), { recursive: true, force: true });
  await fs.rm(join(supportDir(), id), { recursive: true, force: true });
}
