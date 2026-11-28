import assert from "node:assert/strict";

import {
  LAYOUTS,
  changeLayoutArgs,
  cycleArgs,
  flipArgs,
  focusArgs,
  layoutTitle,
  parseState,
  retileArgs,
  setLayoutArgs,
} from "../src/utils/komorebi.ts";
import type { Workspace } from "../src/utils/komorebi.ts";

import { check, run } from "./harness.ts";

// Mirrors the serialization of komorebi's `State`, `Monitor`, `Ring` and
// `Workspace` structs (komorebi/src/state.rs, monitor.rs, ring.rs,
// workspace.rs); most fields are dropped because the extension ignores them.
const STATE = JSON.stringify({
  monitors: {
    elements: [
      {
        id: 1,
        name: "Dell U2720Q",
        workspaces: {
          elements: [
            { name: null, layout: { Default: "BSP" }, tile: true },
            { name: "Code", layout: { Default: "VerticalStack" }, tile: true },
            { name: null, layout: { Custom: [{ width: 0.5, height: 1.0 }] }, tile: true },
            { name: null, layout: { Default: "MadeUp" }, tile: true },
          ],
          focused: 1,
        },
        workspace_names: { "0": "Media", "2": "Chat" },
      },
      {
        id: 2,
        name: "Laptop",
        workspaces: {
          elements: [{ name: "Notes", layout: { Default: "Scrolling" }, tile: true }],
          focused: 0,
        },
      },
    ],
    focused: 0,
  },
  is_paused: false,
});

check("parseState reads monitors and workspaces", () => {
  const state = parseState(STATE);
  assert.ok(state);
  assert.equal(state.monitors.length, 2);
  assert.equal(state.monitors[0]?.name, "Dell U2720Q");
  assert.equal(state.monitors[1]?.name, "Laptop");
  assert.equal(state.monitors[0]?.workspaces.length, 4);
});

check("parseState uses the newer workspace name before workspace_names", () => {
  const state = parseState(STATE);
  assert.equal(state?.monitors[0]?.workspaces[1]?.name, "Code");
  assert.equal(state?.monitors[0]?.workspaces[0]?.name, "Media");
  assert.equal(state?.monitors[0]?.workspaces[2]?.name, "Chat");
});

check("parseState marks only the focused workspace", () => {
  const state = parseState(STATE);
  assert.deepEqual(
    state?.monitors.map((monitor) => monitor.workspaces.map((workspace) => workspace.focused)),
    [
      [false, true, false, false],
      [true],
    ],
  );
});

check("parseState labels default, custom and unknown layouts", () => {
  const state = parseState(STATE);
  assert.equal(state?.monitors[0]?.workspaces[0]?.layout, "BSP");
  assert.equal(state?.monitors[0]?.workspaces[1]?.layout, "Vertical Stack");
  assert.equal(state?.monitors[0]?.workspaces[2]?.layout, "Custom");
  assert.equal(state?.monitors[0]?.workspaces[3]?.layout, "Unknown");
});

check("parseState gives up on output that is not the state JSON", () => {
  assert.equal(parseState("komorebi is not running"), null);
  assert.equal(parseState("{}"), null);
  assert.equal(parseState('{"monitors": {"elements": []}}')?.monitors.length, 0);
});

check("layoutTitle reads the query output and state objects alike", () => {
  assert.equal(layoutTitle("BSP"), "BSP");
  assert.equal(layoutTitle("VerticalStack"), "Vertical Stack");
  assert.equal(layoutTitle("vertical-stack"), "Vertical Stack");
  assert.equal(layoutTitle({ Default: "Grid" }), "Grid");
  assert.equal(layoutTitle({ Custom: [] }), "Custom");
  assert.equal(layoutTitle("None"), "None");
  assert.equal(layoutTitle(undefined), "Unknown");
});

check("layout values are the ones change-layout documents", () => {
  assert.deepEqual(
    LAYOUTS.map((layout) => layout.value),
    [
      "bsp",
      "columns",
      "rows",
      "vertical-stack",
      "horizontal-stack",
      "ultrawide-vertical-stack",
      "grid",
      "right-main-vertical-stack",
      "scrolling",
    ],
  );
});

check("commands match the komorebic CLI", () => {
  assert.deepEqual(changeLayoutArgs("vertical-stack"), ["change-layout", "vertical-stack"]);
  assert.deepEqual(flipArgs("horizontal"), ["flip-layout", "horizontal"]);
  assert.deepEqual(cycleArgs("next"), ["cycle-layout", "next"]);
  assert.deepEqual(retileArgs(), ["retile"]);
});

const named: Workspace = { monitorIndex: 0, index: 1, name: "Code", layout: "BSP", focused: false };
const anonymous: Workspace = { monitorIndex: 1, index: 2, name: null, layout: "BSP", focused: false };

check("a named workspace is addressed by name", () => {
  assert.deepEqual(focusArgs(named), ["focus-named-workspace", "Code"]);
  assert.deepEqual(setLayoutArgs(named, "grid"), ["named-workspace-layout", "Code", "grid"]);
});

check("an unnamed workspace is addressed by monitor and index", () => {
  assert.deepEqual(focusArgs(anonymous), ["focus-monitor-workspace", "1", "2"]);
  assert.deepEqual(setLayoutArgs(anonymous, "rows"), ["workspace-layout", "1", "2", "rows"]);
});

void run();
