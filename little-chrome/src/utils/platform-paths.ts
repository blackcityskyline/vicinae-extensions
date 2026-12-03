import { join } from "node:path";

type Env = Readonly<Record<string, string | undefined>>;

/** `%LOCALAPPDATA%` on Windows, the XDG config root elsewhere. */
export function configRoot(platform: NodeJS.Platform, env: Env, home: string): string {
  if (platform === "win32") return env["LOCALAPPDATA"] || join(home, "AppData", "Local");
  return env["XDG_CONFIG_HOME"] || join(home, ".config");
}

/**
 * Where Chrome may be installed on Windows: the installer adds neither location
 * to `PATH`, and a per-user install goes under `%LOCALAPPDATA%`.
 */
export function windowsChromeDirs(env: Env, home: string): string[] {
  return [
    join(env["PROGRAMFILES"] || "C:\\Program Files", "Google", "Chrome", "Application"),
    join(env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)", "Google", "Chrome", "Application"),
    join(env["LOCALAPPDATA"] || join(home, "AppData", "Local"), "Google", "Chrome", "Application"),
  ];
}
