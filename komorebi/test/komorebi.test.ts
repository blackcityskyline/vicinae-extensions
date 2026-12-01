import assert from "node:assert/strict";

import {
  LAYOUTS,
  changeLayoutArgs,
  cycleArgs,
  flipArgs,
  focusArgs,
  focusedWorkspace,
  layoutTitle,
  parseState,
  retileArgs,
  setLayoutArgs,
  toggleMonocleArgs,
  togglePauseArgs,
  toggleTilingArgs,
  workspaceMode,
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

// A one-monitor state whose only workspace is the focused one, so
// `focusedWorkspace` always answers and `workspaceMode` can be read off it.
function modeState(workspace: Record<string, unknown>, isPaused = false): string {
  return JSON.stringify({
    monitors: {
      elements: [{ name: "Dell", workspaces: { elements: [workspace], focused: 0 } }],
      focused: 0,
    },
    is_paused: isPaused,
  });
}

check("focusedWorkspace finds the workspace its monitor points at", () => {
  const state = parseState(STATE);
  assert.ok(state);
  assert.equal(focusedWorkspace(state)?.name, "Code");
  assert.equal(focusedWorkspace({ monitors: [] }), null);
});

check("workspaceMode labels tiling, monocle, pause and the layout itself", () => {
  const mode = (workspace: Record<string, unknown>, paused = false) => {
    const state = parseState(modeState(workspace, paused));
    assert.ok(state);
    const focused = focusedWorkspace(state);
    assert.ok(focused);
    return workspaceMode(focused);
  };

  assert.equal(mode({ layout: { Default: "Grid" }, tile: true, monocle_container: null }), "Grid");
  assert.equal(mode({ layout: { Default: "Grid" }, tile: false, monocle_container: null }), "Floating");
  assert.equal(mode({ layout: { Default: "Grid" }, monocle_container: { windows: [] } }), "Monocle");
  assert.equal(mode({ layout: { Default: "Grid" }, tile: true, monocle_container: null }, true), "Paused");
  // The bar's own precedence (`MonitorInfo::resolve_layout`): monocle, then the
  // floating layer, and pause only when neither of those is set.
  assert.equal(
    mode({ layout: { Custom: [] }, tile: false, monocle_container: { windows: [] } }, true),
    "Monocle",
  );
  assert.equal(mode({ layout: { Custom: [] }, tile: false, monocle_container: null }, true), "Floating");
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
  assert.deepEqual(toggleTilingArgs(), ["toggle-tiling"]);
  assert.deepEqual(toggleMonocleArgs(), ["toggle-monocle"]);
  assert.deepEqual(togglePauseArgs(), ["toggle-pause"]);
});

const named: Workspace = {
  monitorIndex: 0,
  index: 1,
  name: "Code",
  layout: "BSP",
  focused: false,
  tiling: true,
  monocle: false,
  paused: false,
};
const anonymous: Workspace = {
  monitorIndex: 1,
  index: 2,
  name: null,
  layout: "BSP",
  focused: false,
  tiling: true,
  monocle: false,
  paused: false,
};

check("a named workspace is addressed by name", () => {
  assert.deepEqual(focusArgs(named), ["focus-named-workspace", "Code"]);
  assert.deepEqual(setLayoutArgs(named, "grid"), ["named-workspace-layout", "Code", "grid"]);
});

check("an unnamed workspace is addressed by monitor and index", () => {
  assert.deepEqual(focusArgs(anonymous), ["focus-monitor-workspace", "1", "2"]);
  assert.deepEqual(setLayoutArgs(anonymous, "rows"), ["workspace-layout", "1", "2", "rows"]);
});

void run();
