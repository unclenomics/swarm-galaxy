import { useGT } from "gt-react";
import {
  PanelBottomIcon,
  PanelLeftCloseIcon,
  PanelLeftIcon,
  PanelRightIcon,
  SquareMenuIcon,
} from "lucide-react";

import { workspaceAreaProps } from "../lib/workspaceFocus";
import { Button } from "./ui/button";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";
import { useMobileSidebarSheetMounted, useOptionalSidebar } from "./ui/sidebar";

export interface SmallScreenPanelRailProps {
  readonly threadPanelOpen: boolean;
  readonly rightPanelAvailable: boolean;
  readonly rightPanelOpen: boolean;
  readonly terminalAvailable: boolean;
  readonly terminalOpen: boolean;
  readonly onToggleThreadPanel: () => void;
  readonly onToggleRightPanel: () => void;
  readonly onToggleTerminal: () => void;
}

/**
 * Compact docked toggle rail for <=1280x800 viewports so collapsed shell panels remain
 * one-click and gamepad-focusable without overlapping chat or composer content.
 */
export function SmallScreenPanelRail({
  threadPanelOpen,
  rightPanelAvailable,
  rightPanelOpen,
  terminalAvailable,
  terminalOpen,
  onToggleThreadPanel,
  onToggleRightPanel,
  onToggleTerminal,
}: SmallScreenPanelRailProps) {
  const gt = useGT();
  const sidebar = useOptionalSidebar();
  const mobileSidebarSheetMounted = useMobileSidebarSheetMounted();
  const sidebarOpen = sidebar ? (sidebar.isMobile ? sidebar.openMobile : sidebar.open) : false;

  if (mobileSidebarSheetMounted) return null;

  return (
    <aside
      {...workspaceAreaProps("panel-rail", 5, gt`Workspace panel`)}
      data-small-screen-panel-rail=""
      className="flex w-9 shrink-0 flex-col items-center gap-1 border-l border-border/60 bg-background py-2 [-webkit-app-region:no-drag]"
    >
      {sidebar ? (
        <SharedTooltipTrigger
          render={
            <Button
              size="icon-sm"
              variant={sidebarOpen ? "secondary" : "ghost-muted"}
              aria-label={gt`Toggle main sidebar`}
              aria-expanded={sidebarOpen}
              aria-pressed={sidebarOpen}
              data-small-screen-panel-toggle="sidebar"
              onClick={sidebar.toggleSidebar}
            >
              {sidebarOpen ? (
                <PanelLeftCloseIcon className="size-4" />
              ) : (
                <PanelLeftIcon className="size-4" />
              )}
            </Button>
          }
          label={gt`Toggle main sidebar`}
          side="left"
        />
      ) : null}
      <SharedTooltipTrigger
        render={
          <Button
            size="icon-sm"
            variant={threadPanelOpen ? "secondary" : "ghost-muted"}
            aria-label={gt`Toggle thread details panel`}
            aria-expanded={threadPanelOpen}
            aria-pressed={threadPanelOpen}
            data-small-screen-panel-toggle="threadDetails"
            onClick={onToggleThreadPanel}
          >
            <SquareMenuIcon className="size-4" />
          </Button>
        }
        label={gt`Toggle thread details`}
        side="left"
      />
      <SharedTooltipTrigger
        render={
          <Button
            size="icon-sm"
            variant={rightPanelOpen ? "secondary" : "ghost-muted"}
            aria-label={gt`Toggle right panel`}
            aria-expanded={rightPanelOpen}
            aria-pressed={rightPanelOpen}
            data-small-screen-panel-toggle="rightPanel"
            disabled={!rightPanelAvailable}
            onClick={onToggleRightPanel}
          >
            <PanelRightIcon className="size-4" />
          </Button>
        }
        label={gt`Toggle right panel`}
        side="left"
      />
      <SharedTooltipTrigger
        render={
          <Button
            size="icon-sm"
            variant={terminalOpen ? "secondary" : "ghost-muted"}
            aria-label={gt`Toggle terminal drawer`}
            aria-expanded={terminalOpen}
            aria-pressed={terminalOpen}
            data-small-screen-panel-toggle="terminal"
            disabled={!terminalAvailable}
            onClick={onToggleTerminal}
          >
            <PanelBottomIcon className="size-4" />
          </Button>
        }
        label={gt`Toggle terminal drawer`}
        side="left"
      />
    </aside>
  );
}
