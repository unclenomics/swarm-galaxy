import { createFileRoute } from "@tanstack/react-router";

import { GalaxyPage } from "../components/galaxy/GalaxyPage";

export const Route = createFileRoute("/_chat/galaxy")({
  component: GalaxyPage,
});
