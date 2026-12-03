import { spawn } from "node:child_process";

/**
 * Opens `url` in a Little Zen window through the running browser's command
 * line, detached on purpose: the browser must outlive the launcher, and the
 * window is the point of the command.
 */
export function openLittleWindow(bin: string, url: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, [url], { detached: true, stdio: "ignore" });
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
    child.once("error", reject);
  });
}
