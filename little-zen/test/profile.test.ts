import assert from "node:assert/strict";

import { pickProfile, parseIni } from "../src/utils/profile.ts";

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

// Shaped like a real `~/.config/zen/profiles.ini`: release and development
// profiles, an Install section naming the one `zen-browser` opens, and a
// profile marked Default that is not that one.
const ini = `
[Profile1]
Name=Default Profile
IsRelative=1
Path=2eyw6uyt.Default Profile
Default=1

[Profile0]
Name=Default (release)
IsRelative=1
Path=6630fg0e.Default (release)

[General]
StartWithLastProfile=1
Version=2

[Install15B76BAA26BA15E7]
Default=6630fg0e.Default (release)
Locked=1
`;

const profiles = [
  { path: "2eyw6uyt.Default Profile", placesMtimeMs: 100 },
  { path: "6630fg0e.Default (release)", placesMtimeMs: 300 },
];

check("sections and values are read as written", () => {
  const sections = parseIni(ini);
  const install = sections[sections.length - 1];
  assert.equal(sections[0]?.name, "Profile1");
  assert.equal(sections[0]?.values["Path"], "2eyw6uyt.Default Profile");
  assert.equal(install?.name, "Install15B76BAA26BA15E7");
  assert.equal(install?.values["Default"], "6630fg0e.Default (release)");
});

check("comments, blank lines and lines without a key are ignored", () => {
  const sections = parseIni("# comment\n; other\n\n[Profile0]\nPath=a\nnonsense\n");
  assert.deepEqual(sections, [{ name: "Profile0", values: { Path: "a" } }]);
});

check("the install's default wins over Default=1", () => {
  assert.equal(pickProfile(ini, profiles), "6630fg0e.Default (release)");
});

check("a stale install default falls through to Default=1", () => {
  const stale = ini.replace("Default=6630fg0e.Default (release)", "Default=deleted.Profile");
  assert.equal(pickProfile(stale, profiles), "2eyw6uyt.Default Profile");
});

check("with no hints the newest places.sqlite wins", () => {
  assert.equal(pickProfile("", profiles), "6630fg0e.Default (release)");
  assert.equal(pickProfile("[General]\nVersion=2\n", profiles), "6630fg0e.Default (release)");
});

check("nothing on disk means no profile, not a made-up name", () => {
  assert.equal(pickProfile(ini, []), undefined);
  assert.equal(pickProfile("", []), undefined);
});

console.log(failed === 0 ? `\nall ${passed} checks passed` : `\n${failed} check(s) failed`);
process.exit(failed === 0 ? 0 : 1);
