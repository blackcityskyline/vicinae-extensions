import { BINARY, findZen, currentProfile, type ZenProfile } from "~/api/browser.ts";
import { openLittleWindow } from "~/api/launch.ts";

export interface ZenContext {
  bin: string;
  profile: ZenProfile;
}

type ContextResult = { context: ZenContext } | { error: string };

/** Resolves Zen and its profile, or explains what to install or start. */
export function resolveContext(): ContextResult {
  const zen = findZen();
  if (!zen) {
    return { error: `Zen Browser was not found. Install it or put \`${BINARY}\` on PATH.` };
  }
  const profile = currentProfile(zen.dir);
  if (!profile) {
    return {
      error: `No Zen profile with a places.sqlite in ${zen.dir}. Start Zen once, or check the profile in its settings.`,
    };
  }
  return { context: { bin: zen.bin, profile } };
}

/** Opens `url` in Little Zen. Returns the reason it failed, or undefined on success. */
export async function openInLittleZen(url: string): Promise<string | undefined> {
  if (url === "") return "Type a URL or a search.";
  const resolved = resolveContext();
  if ("error" in resolved) return resolved.error;
  try {
    await openLittleWindow(resolved.context.bin, url);
    return undefined;
  } catch (error) {
    return `Could not start Zen: ${error instanceof Error ? error.message : String(error)}`;
  }
}
