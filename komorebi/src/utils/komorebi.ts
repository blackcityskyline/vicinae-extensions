/**
 * Default layouts komorebic's `change-layout` accepts, in the order komorebi
 * cycles through them (`DefaultLayout::cycle_next` in komorebi-layouts).
 *
 * `token` is how the same layout is spelled in state JSON and in
 * `query focused-workspace-layout`; `value` is the CLI spelling.
 */
export type Layout = {
  value: string;
  token: string;
  title: string;
  description: string;
  keywords: string[];
};

export const LAYOUTS: readonly Layout[] = [
  {
    value: "bsp",
    token: "BSP",
    title: "BSP",
    description: "Main pane on the left, the rest split around it",
    keywords: ["spiral", "default"],
  },
  {
    value: "columns",
    token: "Columns",
    title: "Columns",
    description: "Equal columns side by side",
    keywords: ["vertical", "wal"],
  },
  {
    value: "rows",
    token: "Rows",
    title: "Rows",
    description: "Equal rows stacked top to bottom",
    keywords: ["horizontal", "stack"],
  },
  {
    value: "vertical-stack",
    token: "VerticalStack",
    title: "Vertical Stack",
    description: "Main pane left, the other windows stacked on the right",
    keywords: ["stack"],
  },
  {
    value: "horizontal-stack",
    token: "HorizontalStack",
    title: "Horizontal Stack",
    description: "Main pane on top, the other windows stacked below",
    keywords: ["stack"],
  },
  {
    value: "ultrawide-vertical-stack",
    token: "UltrawideVerticalStack",
    title: "Ultrawide Vertical Stack",
    description: "Stack in the middle, one pane on each side",
    keywords: ["stack", "ultrawide", "21:9"],
  },
  {
    value: "grid",
    token: "Grid",
    title: "Grid",
    description: "Even grid of windows",
    keywords: ["tiles"],
  },
  {
    value: "right-main-vertical-stack",
    token: "RightMainVerticalStack",
    title: "Right Main Vertical Stack",
    description: "Main pane on the right, the other windows stacked on the left",
    keywords: ["stack"],
  },
  {
    value: "scrolling",
    token: "Scrolling",
    title: "Scrolling",
    description: "Columns of a fixed width, panning to the focused one",
    keywords: ["pan", "columns", "niri", "paperwm"],
  },
];

/**
 * The display name of a layout as komorebi reports it: a plain string from
 * `query focused-workspace-layout`, or `{Default: "BSP"}` / `{Custom: [...]}`
 * from the state JSON. Anything else is "Unknown" rather than an empty row.
 */
export function layoutTitle(raw: unknown): string {
  const token = layoutToken(raw);
  if (token === null) return "Unknown";
  if (token === "Custom") return "Custom";
  if (token === "None") return "None";
  const layout = LAYOUTS.find((entry) => entry.token === token || entry.value === token);
  return layout ? layout.title : "Unknown";
}

function layoutToken(raw: unknown): string | null {
  if (typeof raw === "string") return raw;
  if (typeof raw !== "object" || raw === null) return null;

  const { Default: defaultLayout, Custom: customLayout } = raw as Record<string, unknown>;
  if (typeof defaultLayout === "string") return defaultLayout;
  if (customLayout !== undefined) return "Custom";
  return null;
}

export type Workspace = {
  monitorIndex: number;
  index: number;
  name: string | null;
  layout: string;
  focused: boolean;
  /** `tile` in the state JSON: false means the workspace is on the floating layer. */
  tiling: boolean;
  /** `monocle_container` is set: every window is stacked over the others. */
  monocle: boolean;
  /** `is_paused` lives on `State`, so every workspace of a state carries the same value. */
  paused: boolean;
};

export type Monitor = {
  index: number;
  name: string;
  workspaces: Workspace[];
};

export type KomorebiState = {
  monitors: Monitor[];
};

/**
 * Reads `komorebic state`. The shape follows komorebi's `State`, `Monitor` and
 * `Workspace` structs; every field is checked because a komorebi upgrade may
 * add or rename one, and a wrong index would tile the wrong workspace.
 */
export function parseState(stdout: string): KomorebiState | null {
  const root = asRecord(safeJson(stdout));
  const monitorRing = asRecord(root?.monitors);
  if (!root || !monitorRing || !Array.isArray(monitorRing.elements)) return null;

  const paused = root.is_paused === true;

  const monitors = monitorRing.elements.map((value, monitorIndex) => {
    const monitor = asRecord(value) ?? {};
    const workspaceRing = asRecord(monitor.workspaces) ?? {};
    const focusedWorkspace = asIndex(workspaceRing.focused);
    const storedNames = asRecord(monitor.workspace_names) ?? {};

    const workspaces = asArray(workspaceRing.elements).map((value, index): Workspace => {
      const workspace = asRecord(value) ?? {};
      const storedName = storedNames[String(index)];
      return {
        monitorIndex,
        index,
        name:
          typeof workspace.name === "string"
            ? workspace.name
            : typeof storedName === "string"
              ? storedName
              : null,
        layout: layoutTitle(workspace.layout),
        focused: index === focusedWorkspace,
        tiling: workspace.tile !== false,
        monocle: asRecord(workspace.monocle_container) !== null,
        paused,
      };
    });

    const name = typeof monitor.name === "string" && monitor.name.length > 0 ? monitor.name : null;
    return { index: monitorIndex, name: name ?? `Monitor ${monitorIndex + 1}`, workspaces };
  });

  return { monitors };
}

/** The workspace komorebi has focused, over every monitor. */
export function focusedWorkspace(state: KomorebiState): Workspace | null {
  return state.monitors.flatMap((monitor) => monitor.workspaces).find((workspace) => workspace.focused) ?? null;
}

/**
 * What the bar's layout widget prints for a workspace, in the bar's order
 * (`MonitorInfo::resolve_layout`): monocle and the floating layer outrank a
 * pause, which outranks the layout itself.
 */
export function workspaceMode(workspace: Workspace): string {
  if (workspace.monocle) return "Monocle";
  if (!workspace.tiling) return "Floating";
  if (workspace.paused) return "Paused";
  return workspace.layout;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asIndex(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : 0;
}

/** `komorebic change-layout <DEFAULT_LAYOUT>` */
export function changeLayoutArgs(value: string): string[] {
  return ["change-layout", value];
}

/** `komorebic flip-layout <AXIS>` */
export function flipArgs(axis: "horizontal" | "vertical"): string[] {
  return ["flip-layout", axis];
}

/** `komorebic cycle-layout <CYCLE_DIRECTION>`, which is also the only way to reach a custom layout. */
export function cycleArgs(direction: "next" | "previous"): string[] {
  return ["cycle-layout", direction];
}

/** `komorebic retile` */
export function retileArgs(): string[] {
  return ["retile"];
}

/** `komorebic toggle-tiling`, the bar's "Toggle tiling" option. */
export function toggleTilingArgs(): string[] {
  return ["toggle-tiling"];
}

/** `komorebic toggle-monocle`, the bar's "Toggle monocle" option. */
export function toggleMonocleArgs(): string[] {
  return ["toggle-monocle"];
}

/** `komorebic toggle-pause`, the bar's "Toggle pause" option. */
export function togglePauseArgs(): string[] {
  return ["toggle-pause"];
}

/**
 * A workspace is addressed by name when it has one, so the call survives a
 * monitor reordering; the zero-indexed pair is the fallback.
 */
export function focusArgs(workspace: Workspace): string[] {
  return workspace.name !== null
    ? ["focus-named-workspace", workspace.name]
    : ["focus-monitor-workspace", String(workspace.monitorIndex), String(workspace.index)];
}

export function setLayoutArgs(workspace: Workspace, value: string): string[] {
  return workspace.name !== null
    ? ["named-workspace-layout", workspace.name, value]
    : ["workspace-layout", String(workspace.monitorIndex), String(workspace.index), value];
}
