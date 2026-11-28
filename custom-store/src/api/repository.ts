import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";
import {
  expandHome,
  indexUrl,
  mergeEntries,
  sourceKind,
  isSafeId,
  manifestEntry,
  parseIndex,
  type PackageEntry,
  type SourceFailure,
  type SourcesResult,
} from "../utils/repository";

const execFileAsync = promisify(execFile);

/** Where Vicinae looks for user-installed extensions (`Omnicast::dataSearchPaths`). */
export function extensionsDir(): string {
  const dataHome = process.env.XDG_DATA_HOME || join(homedir(), ".local", "share");
  return join(dataHome, "vicinae", "extensions");
}

export function supportDir(): string {
  const dataHome = process.env.XDG_DATA_HOME || join(homedir(), ".local", "share");
  return join(dataHome, "vicinae", "support");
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

async function installArchive(url: string, id: string): Promise<void> {
  const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);

  const archive = join(tmpdir(), `custom-store-${id}.zip`);
  const staging = await stagingDir(id);
  try {
    await fs.writeFile(archive, Buffer.from(await response.arrayBuffer()));
    await execFileAsync("unzip", ["-q", "-o", archive, "-d", staging], { timeout: 60_000 });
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
  report?: (message: string) => void,
): Promise<void> {
  if (!(await exists(join(entry.origin, "node_modules")))) {
    report?.(`Installing dependencies of ${entry.title}`);
    await run("npm", ["install", "--no-audit", "--no-fund"], entry.origin, BUILD_TIMEOUT);
  }

  report?.(`Building ${entry.title}`);
  await run("npm", ["run", "build"], entry.origin, BUILD_TIMEOUT);

  const target = join(extensionsDir(), entry.id);
  if (!(await isBundle(target))) {
    throw new Error(
      `The build script of ${entry.title} ran but did not create ${target}. A Vicinae extension builds with \`vici build\`.`,
    );
  }
}

export async function installPackage(
  entry: PackageEntry,
  report?: (message: string) => void,
): Promise<void> {
  if (!isSafeId(entry.id)) throw new Error(`"${entry.id}" is not a usable extension id`);

  if (entry.source === "remote") return installArchive(entry.origin, entry.id);

  if (!(await isBuiltBundle(entry.origin))) return buildProject(entry, report);

  const staging = await stagingDir(entry.id);
  // A bundle cloned from a repository still carries its `.git` directory.
  await fs.cp(entry.origin, staging, {
    recursive: true,
    filter: (path) => basename(path) !== ".git",
  });
  await promote(staging, entry.id);
}

/** What `ExtensionRegistry::uninstall` removes, minus its private storage. */
export async function removeExtension(id: string): Promise<void> {
  if (!isSafeId(id)) throw new Error(`"${id}" is not a usable extension id`);
  await fs.rm(join(extensionsDir(), id), { recursive: true, force: true });
  await fs.rm(join(supportDir(), id), { recursive: true, force: true });
}
