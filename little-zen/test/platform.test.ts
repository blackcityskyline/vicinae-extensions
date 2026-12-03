import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { configRoot, windowsZenDirs } from "../src/utils/platform-paths.ts";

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

check("Windows keeps profiles under APPDATA", () => {
  assert.equal(
    configRoot("win32", { APPDATA: "C:\\Users\\me\\AppData\\Roaming" }, "C:\\Users\\me"),
    "C:\\Users\\me\\AppData\\Roaming",
  );
});

check("Windows without APPDATA still finds the roaming directory", () => {
  assert.equal(configRoot("win32", {}, "C:\\Users\\me"), join("C:\\Users\\me", "AppData", "Roaming"));
});

check("Linux keeps XDG_CONFIG_HOME and falls back to ~/.config", () => {
  assert.equal(configRoot("linux", { XDG_CONFIG_HOME: "/home/me/.config" }, "/home/me"), "/home/me/.config");
  assert.equal(configRoot("linux", {}, "/home/me"), join("/home/me", ".config"));
});

check("Zen is looked for in both program directories and the per-user one", () => {
  const dirs = windowsZenDirs({ PROGRAMFILES: "P", "PROGRAMFILES(X86)": "P86", LOCALAPPDATA: "L" }, "H");
  assert.deepEqual(dirs, [join("P", "Zen Browser"), join("P86", "Zen Browser"), join("L", "Zen Browser")]);
});

check("a missing program directory falls back to the conventional one", () => {
  const dirs = windowsZenDirs({}, "C:\\Users\\me");
  assert.deepEqual(dirs, [
    join("C:\\Program Files", "Zen Browser"),
    join("C:\\Program Files (x86)", "Zen Browser"),
    join("C:\\Users\\me", "AppData", "Local", "Zen Browser"),
  ]);
});

// The Windows branch cannot be exercised on this machine, so run it against a
// fake platform and install tree: this is what would break if the `.exe` name,
// the roaming profile root or the install locations regressed.
async function checkWindows(): Promise<void> {
  const win = mkdtempSync(join(tmpdir(), "little-zen-win-"));
  const bin = join(win, "bin");
  const roaming = join(win, "roaming");
  const profile = join(roaming, "zen", "abc.Default (release)");
  mkdirSync(bin);
  mkdirSync(profile, { recursive: true });
  writeFileSync(join(bin, "zen.exe"), "#!/bin/sh\n", { mode: 0o755 });
  writeFileSync(join(profile, "places.sqlite"), "");
  writeFileSync(
    join(roaming, "zen", "profiles.ini"),
    "[Profile0]\nPath=abc.Default (release)\n\n[Install1]\nDefault=abc.Default (release)\n",
  );

  process.env["PATH"] = bin;
  process.env["APPDATA"] = roaming;
  process.env["LOCALAPPDATA"] = join(win, "local");
  process.env["PROGRAMFILES"] = join(win, "program-files");
  process.env["PROGRAMFILES(X86)"] = join(win, "program-files-x86");
  Object.defineProperty(process, "platform", { value: "win32" });

  const browser = await import("../src/api/browser.ts");
  const open = await import("../src/api/open.ts");

  check("Windows finds zen.exe and reads profiles from APPDATA", () => {
    const found = browser.findZen();
    assert.equal(found?.bin, join(bin, "zen.exe"));
    assert.equal(found?.dir, join(roaming, "zen"));
    assert.equal(browser.BINARY, "zen.exe");
  });

  check("Windows picks the profile the install opens and sees its history", () => {
    const found = browser.currentProfile(join(roaming, "zen"));
    assert.deepEqual(found, { name: "abc.Default (release)", dir: profile });
    assert.equal(browser.hasHistory(profile), true);
  });

  check("the resolved context carries the binary and the profile", () => {
    const resolved = open.resolveContext();
    assert.deepEqual(resolved, {
      context: { bin: join(bin, "zen.exe"), profile: { name: "abc.Default (release)", dir: profile } },
    });
  });

  process.env["PATH"] = join(win, "nowhere");
  process.env["PROGRAMFILES"] = join(win, "nowhere");
  process.env["PROGRAMFILES(X86)"] = join(win, "nowhere");
  process.env["LOCALAPPDATA"] = join(win, "nowhere");

  check("no install anywhere explains which executable is missing", () => {
    const resolved = open.resolveContext();
    assert.equal("error" in resolved, true);
    assert.match((resolved as { error: string }).error, /zen\.exe/);
  });

  rmSync(win, { recursive: true, force: true });
}

checkWindows().then(() => {
  console.log(failed === 0 ? `\nall ${passed} checks passed` : `\n${failed} check(s) failed`);
  process.exit(failed === 0 ? 0 : 1);
});
