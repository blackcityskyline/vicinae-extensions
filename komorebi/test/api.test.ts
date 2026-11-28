import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

import { changeLayout, flipLayout, getFocusedLayout, getState, KomorebicNotFound } from "~/api/komorebi.ts";
import { check, run } from "./harness.ts";

// The api module spawns `komorebic` from PATH. A shell shim stands in for it so
// these checks run the real spawn path and can record the argv komorebic sees.
// libuv resolves only .exe/.com through PATH on Windows, so a POSIX shim cannot
// run there and the checks are skipped.
if (process.platform === "win32") {
  console.log("skipped: the fake komorebic shim is a POSIX shell script");
} else {
  const bin = mkdtempSync(join(tmpdir(), "komorebic-bin-"));
  const work = mkdtempSync(join(tmpdir(), "komorebic-work-"));
  const argvLog = join(work, "argv.log");
  const statePath = join(work, "state.json");

  writeFileSync(
    statePath,
    JSON.stringify({
      monitors: {
        elements: [
          {
            name: "Dell",
            workspaces: {
              elements: [{ name: "Code", layout: { Default: "VerticalStack" } }],
              focused: 0,
            },
          },
        ],
        focused: 0,
      },
    }),
  );

  writeFileSync(
    join(bin, "komorebic"),
    [
      "#!/bin/sh",
      `printf '%s\\n' "$@" >> "${argvLog}"`,
      'case "$1" in',
      `  state) cat "${statePath}" ;;`,
      '  query) printf "VerticalStack" ;;',
      '  flip-layout) printf "komorebi is not running" >&2; exit 3 ;;',
      '  *) printf "ok" ;;',
      "esac",
      "",
    ].join("\n"),
  );
  chmodSync(join(bin, "komorebic"), 0o755);

  const originalPath = process.env.PATH;
  process.env.PATH = `${bin}${delimiter}${originalPath ?? ""}`;

  function calls(): string[] {
    let text = "";
    try {
      text = readFileSync(argvLog, "utf8");
    } catch {
      return [];
    }
    return text.split("\n").filter((line) => line.length > 0);
  }

  check("getState parses what komorebic prints", async () => {
    const result = await getState();
    assert.ok(result.ok);
    assert.equal(result.value.monitors[0]?.name, "Dell");
    assert.equal(result.value.monitors[0]?.workspaces[0]?.layout, "Vertical Stack");
    assert.deepEqual(calls(), ["state"]);
  });

  check("getFocusedLayout reads the query verb and trims it", async () => {
    const result = await getFocusedLayout();
    assert.ok(result.ok);
    assert.equal(result.value, "VerticalStack");
    assert.deepEqual(calls().slice(-2), ["query", "focused-workspace-layout"]);
  });

  check("changeLayout passes the CLI spelling through", async () => {
    const result = await changeLayout("vertical-stack");
    assert.ok(result.ok);
    assert.deepEqual(calls().slice(-2), ["change-layout", "vertical-stack"]);
  });

  check("a non-zero exit carries komorebi's own message", async () => {
    const result = await flipLayout("horizontal");
    assert.equal(result.ok, false);
    assert.match(result.ok === false ? result.message : "", /komorebi is not running/);
    assert.deepEqual(calls().slice(-2), ["flip-layout", "horizontal"]);
  });

  check("missing komorebic throws the install message instead of a spawn error", async () => {
    process.env.PATH = work;
    await assert.rejects(getState(), (error: unknown) => {
      assert.ok(error instanceof KomorebicNotFound);
      assert.match(error.message, /not found on PATH/);
      return true;
    });
    process.env.PATH = `${bin}${delimiter}${originalPath ?? ""}`;
  });
}

void run();
