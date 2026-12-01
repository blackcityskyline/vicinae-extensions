import { Action, ActionPanel, Icon, List } from "@vicinae/api";
import { useCachedPromise } from "@raycast/utils";

import {
  changeLayout,
  cycleLayout,
  flipLayout,
  getState,
  retile,
  toggleMonocle,
  togglePause,
  toggleTiling,
} from "~/api/komorebi";
import { runAndReport } from "~/components/feedback";
import { LAYOUTS, focusedWorkspace, workspaceMode } from "~/utils/komorebi";

export default function LayoutCommand() {
  const { data, isLoading, error, revalidate } = useCachedPromise(getState);

  // komorebic exits non-zero when komorebi is not running; that is a failure of
  // the window manager, not of the extension, so it needs its own empty view.
  const failure = data && !data.ok ? data : null;
  const focused = data?.ok ? focusedWorkspace(data.value) : null;
  const mode = focused ? workspaceMode(focused) : null;
  const focusedLayout = focused?.layout ?? null;

  if (error || failure) {
    return (
      <List>
        <List.EmptyView
          icon={Icon.Warning}
          title={error ? "komorebic is not installed" : "Komorebi is not answering"}
          description={error?.message ?? failure?.message}
          actions={
            <ActionPanel>
              <Action title="Try Again" shortcut="refresh" icon={Icon.ArrowClockwise} onAction={revalidate} />
            </ActionPanel>
          }
        />
      </List>
    );
  }

  const apply = async (value: string, title: string) => {
    if (await runAndReport(() => changeLayout(value), `Layout set to ${title}`)) await revalidate();
  };

  return (
    <List
      isLoading={isLoading}
      searchBarPlaceholder="Layout to apply to the focused workspace"
    >
      <List.Section
        title="Layouts"
        subtitle={
          mode
            ? mode === focusedLayout
              ? `Focused workspace is ${mode}`
              : `Focused workspace is ${mode}, ${focusedLayout} layout`
            : "Applied to the focused workspace"
        }
      >
        {LAYOUTS.map((layout) => (
          <List.Item
            key={layout.value}
            title={layout.title}
            subtitle={layout.description}
            keywords={layout.keywords}
            icon={Icon.AppWindowGrid2x2}
            accessories={
              focusedLayout === layout.title ? [{ tag: { value: "current", color: "Green" } }] : []
            }
            actions={
              <ActionPanel>
                <Action
                  title={`Set ${layout.title}`}
                  icon={Icon.Check}
                  shortcut={{ modifiers: ["ctrl"], key: "a" }}
                  onAction={() => apply(layout.value, layout.title)}
                />
                <Action
                  title="Flip Horizontal"
                  icon={Icon.ArrowsContract}
                  shortcut={{ modifiers: ["ctrl"], key: "h" }}
                  onAction={async () => {
                    if (await runAndReport(() => flipLayout("horizontal"), "Layout flipped horizontally")) {
                      await revalidate();
                    }
                  }}
                />
                <Action
                  title="Flip Vertical"
                  icon={Icon.ArrowsExpand}
                  shortcut={{ modifiers: ["ctrl"], key: "v" }}
                  onAction={async () => {
                    if (await runAndReport(() => flipLayout("vertical"), "Layout flipped vertically")) {
                      await revalidate();
                    }
                  }}
                />
                <Action
                  title="Next Layout"
                  icon={Icon.Forward}
                  shortcut={{ modifiers: ["ctrl"], key: "arrowRight" }}
                  onAction={async () => {
                    if (await runAndReport(() => cycleLayout("next"), "Switched to the next layout")) {
                      await revalidate();
                    }
                  }}
                />
                <Action
                  title="Previous Layout"
                  icon={Icon.ArrowLeft}
                  shortcut={{ modifiers: ["ctrl"], key: "arrowLeft" }}
                  onAction={async () => {
                    if (await runAndReport(() => cycleLayout("previous"), "Switched to the previous layout")) {
                      await revalidate();
                    }
                  }}
                />
                <Action
                  title="Retile Windows"
                  icon={Icon.ArrowClockwise}
                  shortcut={{ modifiers: ["ctrl"], key: "t" }}
                  onAction={async () => {
                    if (await runAndReport(retile, "Windows retiled")) await revalidate();
                  }}
                />
                <Action
                  title="Toggle Tiling"
                  icon={Icon.AppWindowSidebarLeft}
                  shortcut={{ modifiers: ["ctrl"], key: "f" }}
                  onAction={async () => {
                    if (await runAndReport(toggleTiling, "Tiling toggled")) await revalidate();
                  }}
                />
                <Action
                  title="Toggle Monocle"
                  icon={Icon.AppWindow}
                  shortcut={{ modifiers: ["ctrl"], key: "m" }}
                  onAction={async () => {
                    if (await runAndReport(toggleMonocle, "Monocle toggled")) await revalidate();
                  }}
                />
                <Action
                  title="Toggle Pause"
                  icon={Icon.Pause}
                  shortcut={{ modifiers: ["ctrl"], key: "p" }}
                  onAction={async () => {
                    if (await runAndReport(togglePause, "Pause toggled")) await revalidate();
                  }}
                />
              </ActionPanel>
            }
          />
        ))}
      </List.Section>
    </List>
  );
}
