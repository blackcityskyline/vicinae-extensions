import { execFile } from "node:child_process";

import {
  changeLayoutArgs,
  cycleArgs,
  flipArgs,
  focusArgs,
  parseState,
  retileArgs,
  setLayoutArgs,
  toggleMonocleArgs,
  togglePauseArgs,
  toggleTilingArgs,
} from "~/utils/komorebi";
import type { KomorebiState, Workspace } from "~/utils/komorebi";

export type KomorebiResult<T> = { ok: true; value: T } | { ok: false; message: string };

export class KomorebicNotFound extends Error {
  constructor() {
    super(
      "komorebic was not found on PATH. Install komorebi, add the folder holding komorebic.exe " +
        "to PATH, then run this command again.",
    );
    this.name = "KomorebicNotFound";
  }
}

type RunResult = { stdout: string; stderr: string; exitCode: number };

function run(args: string[]): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    execFile(
      "komorebic",
      args,
      { maxBuffer: 32 * 1024 * 1024, encoding: "utf8", timeout: 15_000, windowsHide: true },
      (error, stdout, stderr) => {
        if (!error) return resolve({ stdout, stderr, exitCode: 0 });

        const err = error as NodeJS.ErrnoException & { code?: number | string };
        if (err.code === "ENOENT") return reject(new KomorebicNotFound());

        const code = typeof err.code === "number" ? err.code : 1;
        resolve({ stdout, stderr: stderr || err.message, exitCode: code });
      },
    );
  });
}

/**
 * Runs a komorebic subcommand. A non-zero exit usually means komorebi is not
 * running, and its own wording is more useful than a generic failure.
 */
async function execute(args: string[]): Promise<KomorebiResult<string>> {
  let result: RunResult;
  try {
    result = await run(args);
  } catch (error) {
    if (error instanceof KomorebicNotFound) throw error;
    return { ok: false, message: (error as Error).message };
  }

  if (result.exitCode !== 0) {
    const said = result.stderr.trim() || result.stdout.trim();
    return {
      ok: false,
      message: said || `komorebic ${args[0] ?? ""} exited with code ${result.exitCode}.`,
    };
  }
  return { ok: true, value: result.stdout };
}

export async function getState(): Promise<KomorebiResult<KomorebiState>> {
  const result = await execute(["state"]);
  if (!result.ok) return result;

  const state = parseState(result.value);
  if (state === null) {
    return { ok: false, message: "komorebic state returned JSON this extension could not read." };
  }
  return { ok: true, value: state };
}

export function changeLayout(value: string): Promise<KomorebiResult<string>> {
  return execute(changeLayoutArgs(value));
}

export function flipLayout(axis: "horizontal" | "vertical"): Promise<KomorebiResult<string>> {
  return execute(flipArgs(axis));
}

export function cycleLayout(direction: "next" | "previous"): Promise<KomorebiResult<string>> {
  return execute(cycleArgs(direction));
}

export function retile(): Promise<KomorebiResult<string>> {
  return execute(retileArgs());
}

export function toggleTiling(): Promise<KomorebiResult<string>> {
  return execute(toggleTilingArgs());
}

export function toggleMonocle(): Promise<KomorebiResult<string>> {
  return execute(toggleMonocleArgs());
}

export function togglePause(): Promise<KomorebiResult<string>> {
  return execute(togglePauseArgs());
}

export function focusWorkspace(workspace: Workspace): Promise<KomorebiResult<string>> {
  return execute(focusArgs(workspace));
}

export function setWorkspaceLayout(workspace: Workspace, value: string): Promise<KomorebiResult<string>> {
  return execute(setLayoutArgs(workspace, value));
}
