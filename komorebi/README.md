# Komorebi

Change and inspect komorebi workspace layouts through `komorebic`. Needs
komorebi running and `komorebic.exe` on `PATH`.

## Commands

- **Change Layout** — the nine default layouts. Enter applies one to the focused
  workspace; the current layout is tagged. The header says which mode the
  focused workspace is in — `Monocle`, `Floating`, `Paused` or the layout —
  matching the bar's own layout widget. Also flips, cycles, retiles, and
  toggles those three modes.
- **Workspace Layouts** — every monitor and its workspaces as `komorebic state`
  reports them, with the layout each one is on. Focus one, or set the layout it
  uses.

Custom layouts are shown as `Custom` but cannot be applied from here:
`change-layout` takes only the nine defaults, and the custom verbs
(`workspace-custom-layout`, `named-workspace-custom-layout`,
`load-custom-layout`) take a file path the extension has no way to name. While a
workspace is on a custom layout **Next Layout** does nothing, because
`cycle-layout` only cycles the defaults.

A workspace with `layout_rules` in `komorebi.json` refuses a manual layout
change until the rules are cleared (`komorebic clear-workspace-layout-rules`).

## Keybindings

| Key | Action |
| --- | --- |
| `ctrl+a` | apply the layout / focus the workspace |
| `ctrl+h` | flip horizontally |
| `ctrl+v` | flip vertically |
| `ctrl+arrowRight` | next layout |
| `ctrl+arrowLeft` | previous layout |
| `ctrl+t` | retile windows |
| `ctrl+f` | toggle tiling (floating layer) |
| `ctrl+m` | toggle monocle |
| `ctrl+p` | toggle pause |
| `ctrl+l` | set a workspace's layout (submenu) |
| `ctrl+r` | reread the state |

## What it touches

Nothing leaves the machine. The extension runs `komorebic` and reads its output;
it has no network code and stores nothing.

## Facts and gaps

Checked against komorebi's source and CLI reference on 2026-11-28:

- The `change-layout` values and the layout set come from
  `komorebi-layouts/src/default_layout.rs`; `flip-layout`, `cycle-layout`,
  `retile`, `toggle-tiling`, `toggle-monocle`, `toggle-pause`,
  `focus-named-workspace`, `focus-monitor-workspace`,
  `named-workspace-layout` and `workspace-layout` are the verbs named in
  `docs/cli/`.
- The three toggles are the non-default options of the bar's layout widget
  (`komorebi-bar/src/widgets/komorebi_layout.rs`: `Floating` sends
  `ToggleTiling`, `Monocle` sends `ToggleMonocle`, `Paused` sends
  `TogglePause`). The bar also has a separate workspace-layer widget
  (`toggle-workspace-layer`) that this extension does not expose.
- `cycle-layout` only walks the defaults and leaves a custom layout alone
  (`WindowManager::cycle_layout` in `komorebi/src/window_manager.rs`); the
  custom-layout verbs exist in `komorebic/src/main.rs` but are excluded from
  the generated `docs/cli/` pages.
- `komorebic state` is parsed for `monitors.elements[].workspaces.elements[]`,
  each workspace's `name`, `layout` (`{Default: "BSP"}` or `{Custom: …}`),
  `tile` and `monocle_container`, and the state's top-level `is_paused`. The
  header follows `MonitorInfo::resolve_layout` in the bar: monocle, then the
  floating layer, then a pause, then the layout. `is_paused` is global, so every
  workspace carries the same value.
  Monitor and workspace indexes are the array positions, which is what
  `workspace-layout <MONITOR> <WORKSPACE>` takes given a zero-indexed ring.
  A workspace with a name is addressed by name instead, so a monitor reorder
  does not retarget the call.
- `npm run lint`, `npm run check`, `npm test` and `npm run build` pass on Linux,
  and both commands load in Vicinae for Linux (`Loaded extension
  komorebi:layout` / `komorebi:workspaces`, no error after). There is no
  komorebi here, so neither command was exercised against a running window
  manager: the empty view is what ran. The state parsing is covered by
  `test/komorebi.test.ts` and the spawn path, argv and error handling by
  `test/api.test.ts` against a fake `komorebic`. Whether a Windows build of
  Vicinae spawns `komorebic.exe` from the same worker is untested;
  [`WINDOWS-TEST.md`](WINDOWS-TEST.md) is the checklist for closing that gap.
