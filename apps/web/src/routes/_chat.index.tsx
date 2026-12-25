import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useEffect, useEffectEvent, useRef } from "react";

import { HostedEmptyState } from "../components/HostedEmptyState";
import { useEnvironments } from "../state/environments";

function ChatIndexRouteView() {
  const { authGateState } = Route.useRouteContext();
  const { environments, isReady } = useEnvironments();

  if (authGateState.status === "hosted-static") {
    if (!isReady) return null;
    if (environments.length === 0) return <HostedEmptyState />;
  }

  return <IndexGalaxyRedirect />;
}

function IndexGalaxyRedirect() {
  const router = useRouter();
  // Read at effect time; this page can stay mounted while the router is already navigating away.
  const isStillOnIndex = useEffectEvent(() => router.state.location.pathname === "/");
  const redirectedRef = useRef(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- GE-first shell always lands on the Galaxy board instead of legacy T3 chat drafts
  useEffect(() => {
    if (redirectedRef.current || !isStillOnIndex()) {
      return;
    }
    redirectedRef.current = true;
    void router.navigate({ to: "/galaxy", replace: true });
  }, [router]);

  return null;
}

export const Route = createFileRoute("/_chat/")({
  component: ChatIndexRouteView,
});
