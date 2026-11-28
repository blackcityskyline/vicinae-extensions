import { Action, ActionPanel, Icon, List } from "@vicinae/api";
import { useCachedPromise } from "@raycast/utils";

import { focusWorkspace, getState, setWorkspaceLayout } from "~/api/komorebi";
import { runAndReport } from "~/components/feedback";
import { LAYOUTS } from "~/utils/komorebi";

export default function WorkspacesCommand() {
  const { data, isLoading, error, revalidate } = useCachedPromise(getState);

  const failure = data && !data.ok ? data : null;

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

  const monitors = data?.ok ? data.value.monitors : [];

  return (
    <List isLoading={isLoading} searchBarPlaceholder="Workspace">
      {monitors.map((monitor) => (
        <List.Section
          key={monitor.index}
          title={monitor.name}
          subtitle={`Monitor ${monitor.index + 1} · ${monitor.workspaces.length} workspaces`}
        >
          {monitor.workspaces.map((workspace) => (
            <List.Item
              key={`${monitor.index}-${workspace.index}`}
              title={workspace.name ?? `Workspace ${workspace.index + 1}`}
              subtitle={workspace.focused ? "Focused" : undefined}
              keywords={[workspace.layout, `monitor ${monitor.index + 1}`]}
              icon={Icon.AppWindow}
              active={workspace.focused}
              accessories={[{ tag: { value: workspace.layout, color: workspace.focused ? "Green" : "Gray" } }]}
              actions={
                <ActionPanel>
                  <Action
                    title="Focus Workspace"
                    icon={Icon.ArrowRight}
                    shortcut={{ modifiers: ["ctrl"], key: "a" }}
                    onAction={async () => {
                      if (await runAndReport(() => focusWorkspace(workspace), "Workspace focused")) await revalidate();
                    }}
                  />
                  <ActionPanel.Submenu
                    title={`Set Layout (now ${workspace.layout})`}
                    icon={Icon.AppWindowGrid2x2}
                    shortcut={{ modifiers: ["ctrl"], key: "l" }}
                  >
                    {LAYOUTS.map((layout) => (
                      <Action
                        key={layout.value}
                        title={layout.title}
                        icon={Icon.Check}
                        onAction={async () => {
                          if (
                            await runAndReport(
                              () => setWorkspaceLayout(workspace, layout.value),
                              `${workspace.name ?? `Workspace ${workspace.index + 1}`} set to ${layout.title}`,
                            )
                          ) {
                            await revalidate();
                          }
                        }}
                      />
                    ))}
                  </ActionPanel.Submenu>
                </ActionPanel>
              }
            />
          ))}
        </List.Section>
      ))}
      {!isLoading && monitors.length === 0 && (
        <List.EmptyView
          icon={Icon.Warning}
          title="No workspaces"
          description="komorebic state listed no monitors. Start komorebi and try again."
          actions={
            <ActionPanel>
              <Action title="Try Again" shortcut="refresh" icon={Icon.ArrowClockwise} onAction={revalidate} />
            </ActionPanel>
          }
        />
      )}
    </List>
  );
}
