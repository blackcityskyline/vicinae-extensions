import { join } from "node:path";

type Env = Readonly<Record<string, string | undefined>>;

/** `%APPDATA%` on Windows, the XDG config root elsewhere. */
export function configRoot(platform: NodeJS.Platform, env: Env, home: string): string {
  if (platform === "win32") return env["APPDATA"] || join(home, "AppData", "Roaming");
  return env["XDG_CONFIG_HOME"] || join(home, ".config");
}

/**
 * Where Zen may be installed on Windows: the machine-wide installer does not add
 * its directory to `PATH`, and the per-user one goes under `%LOCALAPPDATA%`.
 */
export function windowsZenDirs(env: Env, home: string): string[] {
  return [
    join(env["PROGRAMFILES"] || "C:\\Program Files", "Zen Browser"),
    join(env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)", "Zen Browser"),
    join(env["LOCALAPPDATA"] || join(home, "AppData", "Local"), "Zen Browser"),
  ];
}
