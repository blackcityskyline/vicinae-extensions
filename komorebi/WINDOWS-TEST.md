# Testing on Windows

The extension was written and checked on Linux; nothing here ran against a live
komorebi. This checklist closes that gap. Run it on a Windows 11 machine with
komorebi, and report per item: PASS/FAIL plus the evidence named below. Change
no source and no test to make an item pass — a test that was bent to fit is a
FAIL with the diff included.

## 0. Prerequisites

```powershell
komorebic query version          # any version string
komorebic query focused-monitor-index
komorebic state | Select-Object -First 1
vicinae version                  # only if the Windows build ships the CLI
```

If `vicinae` is not on `PATH`, drive everything from the launcher UI instead and
read the log from Vicinae's own log view; say in the report which route was
used.

Record: Windows build, komorebi version, Vicinae version, monitor count and
resolution.

If `komorebic` is not on `PATH`, stop and report that — the extension searches
`PATH` through the OS and has no path preference to fall back on.

## 1. Install and static checks

From `komorebi/`:

```powershell
npm ci
npm run lint
npm run check
npm test
npm run build
```

Expected: `npm test` runs both self-check files. `test/api.test.ts` prints
`skipped: the fake komorebic shim is a POSIX shell script` on Windows — that is
by design, not a failure. `npm run build` ends with
`built extension successfully - output at <dir>`; record `<dir>`.

## 2. Commands load

Open the launcher, type `Change Layout`, run it; then `Workspace Layouts`.

Expected: each renders a list, not an error screen, and the log shows
`Loaded extension komorebi:layout` / `komorebi:workspaces` with no
`Extension exited prematurely` after either.

If the `vicinae` CLI is present, the same without the typing:

```powershell
vicinae "vicinae://launch/@black/komorebi/layout"
vicinae "vicinae://launch/@black/komorebi/workspaces"
vicinae logs | Select-String "komorebi"
```

A deeplink starts the command worker whether or not a window appears — do not
count it as a render check on its own.

## 3. Focused layout (Change Layout)

For each row below: with that workspace focused, note
`komorebic query focused-workspace-layout`, apply the layout from the command,
then query again.

| Row | Expected query output | Expected on screen |
| --- | --- | --- |
| BSP | `BSP` | main pane left, others spiral |
| Columns | `Columns` | equal columns |
| Rows | `Rows` | equal rows |
| Vertical Stack | `VerticalStack` | main left, stack right |
| Horizontal Stack | `HorizontalStack` | main top, stack below |
| Ultrawide Vertical Stack | `UltrawideVerticalStack` | stack centre, one pane each side |
| Grid | `Grid` | even grid |
| Right Main Vertical Stack | `RightMainVerticalStack` | main right, stack left |
| Scrolling | `Scrolling` | fixed-width columns |

Also check: the row of the active layout carries the green `current` tag, and
`query focused-workspace-layout` (not the tag) decides it.

## 4. Flip, cycle, retile

- **Flip Horizontal** / **Flip Vertical**: the tiling mirrors in place; no
  `komorebic` error toast. komorebi has no query for the flip axis, so this is a
  visual check only — say so in the report.
- **Next Layout** / **Previous Layout**: from BSP, next must be Columns, then
  Rows, then VerticalStack, then HorizontalStack, then UltrawideVerticalStack,
  then Grid, then RightMainVerticalStack, then Scrolling, then back to BSP.
  Previous walks the same ring backwards.
- **Retile Windows**: move a window partly off-screen with the mouse, retile,
  the window returns to its tile.
- With a workspace on a **custom** layout (set with
  `komorebic workspace-custom-layout 0 0 C:\path\layout.json`): the row shows
  `Custom`, and Next/Previous do nothing. Confirm and record — this is the
  documented behaviour, not a bug.

## 5. Workspace list

```powershell
komorebic state > state.json
```

Compare against the Workspace Layouts command: one section per monitor, section
title = monitor `name`, one row per workspace, name from the state, layout tag
equal to that workspace's `layout` in `state.json` (`{Default: "…"}` maps to the
table in §3), the focused workspace marked active. Unnamed workspaces show
`Workspace <n>` where `<n>` is the zero-indexed position + 1.

## 6. Focus and per-workspace layout

- **Focus Workspace** on a row: `komorebic query focused-monitor-index` and
  `focused-workspace-index` must report that row's monitor and workspace.
- **Set Layout** on a *named* workspace that is not focused: pick Grid, focus
  it, `query focused-workspace-layout` must be `Grid`. The command must not
  have changed the focused workspace.
- Same for an *unnamed* workspace: pick Rows, focus it, query must be `Rows`.
- **Two monitors**: apply Rows to workspace 1 of the second monitor. If the
  first monitor's workspace 1 changed instead, the monitor index mapping is
  wrong — report it with `state.json` and both monitor names.
- Persistence: `workspace-layout` is a runtime change. Restart komorebi (or
  `komorebic reload-configuration`) and record whether the layout survived; the
  extension does not write `komorebi.json`, so it should return to whatever the
  config sets.

## 7. Negative paths

| Case | Expected |
| --- | --- |
| `komorebic stop`, then open either command | failure view titled "Komorebi is not answering" with komorebi's own message |
| `komorebic start`, press `ctrl+r` | list loads without restarting Vicinae |
| remove `komorebic.exe` from `PATH`, relaunch | failure view titled "komorebic is not installed" with the PATH hint |
| workspace with `layout_rules` in `komorebi.json`, apply a layout | komorebi refuses; toast title "Komorebi failed" with its reason, UI unchanged |
| layout change to a workspace whose layout is already that layout | success toast, no error |

Record the exact wording of every failure message; it comes from komorebi and
is not asserted anywhere in the tests.

## 8. Idle behaviour

Leave Vicinae idle for five minutes with both commands closed, then check in
Task Manager that no `komorebic.exe` or `node.exe` process from the extension
remains. The extension spawns `komorebic` only when a command runs.

## Report

Return:

1. Versions and monitor layout from §0.
2. PASS/FAIL per numbered section, with the row-level detail for §3–§6.
3. Every failure message verbatim and the command that produced it.
4. `komorebic query focused-workspace-layout` outputs before/after one failing
   change, if any.
5. `state.json` trimmed to one monitor if a parse or index bug appears — check
   it for window titles before attaching.
6. Any mismatch between `README.md` and observed behaviour, quoted.
