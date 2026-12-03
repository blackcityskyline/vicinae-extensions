import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { configRoot, windowsChromeDirs } from "../src/utils/platform-paths.ts";

let passed = 0;
let failed = 0;

function check(name: string, body: () => void): void {
  try {
    body();
    passed += 1;
    console.log(`ok   ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`FAIL ${name}`);
    console.log(`     ${(error as Error).message.split("\n").slice(0, 6).join("\n     ")}`);
  }
}

check("Windows keeps its Chrome data under LOCALAPPDATA", () => {
  assert.equal(configRoot("win32", { LOCALAPPDATA: "C:\\Users\\me\\AppData\\Local" }, "C:\\Users\\me"), "C:\\Users\\me\\AppData\\Local");
});

check("Windows without LOCALAPPDATA still finds the per-user directory", () => {
  assert.equal(configRoot("win32", {}, "C:\\Users\\me"), join("C:\\Users\\me", "AppData", "Local"));
});

check("Linux keeps XDG_CONFIG_HOME and falls back to ~/.config", () => {
  assert.equal(configRoot("linux", { XDG_CONFIG_HOME: "/home/me/.config" }, "/home/me"), "/home/me/.config");
  assert.equal(configRoot("linux", {}, "/home/me"), join("/home/me", ".config"));
  assert.equal(configRoot("darwin", {}, "/Users/me"), join("/Users/me", ".config"));
});

check("Chrome is looked for in both program directories and the per-user one", () => {
  const dirs = windowsChromeDirs({ PROGRAMFILES: "P", "PROGRAMFILES(X86)": "P86", LOCALAPPDATA: "L" }, "H");
  assert.deepEqual(dirs, [
    join("P", "Google", "Chrome", "Application"),
    join("P86", "Google", "Chrome", "Application"),
    join("L", "Google", "Chrome", "Application"),
  ]);
});

check("a missing program directory falls back to the conventional one", () => {
  const dirs = windowsChromeDirs({}, "C:\\Users\\me");
  assert.equal(dirs.length, 3);
  assert.equal(dirs[0], join("C:\\Program Files", "Google", "Chrome", "Application"));
  assert.equal(dirs[1], join("C:\\Program Files (x86)", "Google", "Chrome", "Application"));
  assert.equal(dirs[2], join("C:\\Users\\me", "AppData", "Local", "Google", "Chrome", "Application"));
});

// The Windows branch cannot be exercised on this machine, so run it against a
// fake platform and install tree: this is what would break if the per-user
// install location or the .exe name regressed.
async function checkWindows(): Promise<void> {
  const win = mkdtempSync(join(tmpdir(), "little-chrome-win-"));
  mkdirSync(join(win, "bin"));
  writeFileSync(join(win, "bin", "chrome.exe"), "#!/bin/sh\n", { mode: 0o755 });
  process.env["PATH"] = join(win, "bin");
  process.env["LOCALAPPDATA"] = join(win, "local");
  process.env["PROGRAMFILES"] = join(win, "program-files");
  process.env["PROGRAMFILES(X86)"] = join(win, "program-files-x86");
  Object.defineProperty(process, "platform", { value: "win32" });

  const browser = await import("../src/api/browser.ts");

  check("Windows finds chrome.exe and reads the per-user User Data directory", () => {
    const found = browser.findBrowser("auto");
    assert.equal(found?.def.id, "chrome");
    assert.equal(found?.bin, join(win, "bin", "chrome.exe"));
    assert.equal(browser.userDataDir(found!.def), join(win, "local", "Google", "Chrome", "User Data"));
    assert.deepEqual(browser.installedTitles(), ["Chrome"]);
    assert.deepEqual(browser.supportedTitles(), ["Chrome"]);
  });

  rmSync(win, { recursive: true, force: true });
}

checkWindows().then(() => {
  console.log(failed === 0 ? `\nall ${passed} checks passed` : `\n${failed} check(s) failed`);
  process.exit(failed === 0 ? 0 : 1);
});
