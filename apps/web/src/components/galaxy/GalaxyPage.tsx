import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react";
import { MessagesSquareIcon, RotateCwIcon } from "lucide-react";
import { useState } from "react";

import { isElectron } from "~/env";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { workspaceAreaProps } from "../../lib/workspaceFocus";
import {
  useConnectedEnvironmentIds,
  useEnvironments,
  usePrimaryEnvironmentId,
} from "../../state/environments";
import {
  GALAXY_VIEW_NAME,
  refreshGalaxyBoardAddress,
  useGalaxyBoardAddress,
} from "../../state/galaxy";
import { Button } from "../ui/button";
import { Empty, EmptyContent, EmptyHeader, EmptyTitle } from "../ui/empty";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarInset } from "../ui/sidebar";
import { Spinner } from "../ui/spinner";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { GalaxyChatDock } from "./GalaxyChatDock";
import { useGalaxyViewState } from "./galaxyViewState";

/** The board keeps its whole width below this; the chat opens over the side of it on request. */
const COLLAPSE_CHAT_BELOW_PX = 1440;

function BoardFrame({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const address = useGalaxyBoardAddress(environmentId);
  // The first address is kept: a later ticket for the same board would only reload it.
  const [source, setSource] = useState<string | null>(null);
  if (source === null && address.status === "ready") setSource(address.url);

  if (source !== null) {
    return (
      <iframe
        src={source}
        title={GALAXY_VIEW_NAME}
        className="size-full border-0"
        allow="clipboard-write; fullscreen"
        // The board is trusted like the app and needs its own origin; the sandbox only stops
        // one of its links from navigating the whole app away.
        // oxlint-disable-next-line react/iframe-missing-sandbox -- see above
        sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals"
      />
    );
  }
  if (address.status === "failed") {
    return (
      <Empty className="size-full">
        <EmptyHeader>
          <EmptyTitle>{gt`Could not reach the board`}</EmptyTitle>
        </EmptyHeader>
        <EmptyContent>
          <Button
            size="sm"
            variant="outline"
            onClick={() => refreshGalaxyBoardAddress(environmentId)}
          >{gt`Retry`}</Button>
        </EmptyContent>
      </Empty>
    );
  }
  return (
    <div className="flex size-full items-center justify-center">
      <Spinner />
    </div>
  );
}

export function GalaxyPage() {
  const gt = useGT();
  const [view, updateView] = useGalaxyViewState();
  const { environments } = useEnvironments();
  const connectedIds = useConnectedEnvironmentIds();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const connected = environments.filter((environment) =>
    connectedIds.includes(environment.environmentId),
  );
  // The board runs on one computer; any connected environment can be asked for theirs.
  const environment =
    connected.find((entry) => entry.environmentId === view.environmentId) ??
    connected.find((entry) => entry.environmentId === primaryEnvironmentId) ??
    connected[0] ??
    null;
  const narrow = useMediaQuery({ max: COLLAPSE_CHAT_BELOW_PX });
  const chatOpen = view.chatOpen ?? !narrow;
  const [reloads, setReloads] = useState(0);
  const reload = () => {
    if (environment === null) return;
    refreshGalaxyBoardAddress(environment.environmentId);
    setReloads((count) => count + 1);
  };

  return (
    <SidebarInset
      {...workspaceAreaProps("galaxy", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader electron={isElectron} className="border-b">
          <WorkspaceBreadcrumb ariaLabel={gt`Galaxy breadcrumb`} className="flex-1">
            <WorkspaceBreadcrumbItem current>
              <h1 className="truncate">{GALAXY_VIEW_NAME}</h1>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
          {environment !== null && connected.length > 1 ? (
            <Select
              value={environment.environmentId}
              onValueChange={(value) => {
                if (value !== null) updateView({ environmentId: value });
              }}
            >
              <SelectTrigger
                size="sm"
                className="w-auto max-w-72"
                aria-label={gt({ context: "a T3 Code server to pick" })`Environment`}
              >
                <SelectValue>{environment.label}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {connected.map((entry) => (
                  <SelectItem key={entry.environmentId} value={entry.environmentId}>
                    {entry.label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          ) : null}
          <SharedTooltipTrigger
            render={
              <Button
                size="icon-sm"
                variant="ghost-muted"
                aria-label={gt`Reload board`}
                disabled={environment === null}
                onClick={reload}
              >
                <RotateCwIcon />
              </Button>
            }
            label={gt`Reload board`}
            side="bottom"
          />
          <Button
            size="sm"
            variant={chatOpen ? "secondary" : "outline"}
            aria-pressed={chatOpen}
            onClick={() => updateView({ chatOpen: !chatOpen })}
          >
            <MessagesSquareIcon />
            {gt({ context: "button that shows or hides the chat sidebar" })`Chat`}
          </Button>
        </WorkspacePageHeader>
        <div className="relative flex min-h-0 flex-1">
          <div className="min-h-0 min-w-0 flex-1">
            {environment === null ? (
              <Empty className="size-full">
                <EmptyHeader>
                  <EmptyTitle>{gt`No environment connected`}</EmptyTitle>
                </EmptyHeader>
              </Empty>
            ) : (
              <BoardFrame
                key={`${environment.environmentId}:${reloads}`}
                environmentId={environment.environmentId}
              />
            )}
          </div>
          {chatOpen ? (
            <GalaxyChatDock overlay={narrow} onClose={() => updateView({ chatOpen: false })} />
          ) : null}
        </div>
      </div>
    </SidebarInset>
  );
}
