"use client";

import { useSearchParams } from "next/navigation";
import { AgentListSkeleton } from "@/features/mcp/agent-list-skeleton";
import { AgentsFrame, LatestChangesSkeleton } from "@/features/mcp/agents-frame";
import { readAgentsView } from "@/features/mcp/agents-view";

/** Runs in the browser because Next.js doesn't tell a loading screen on the server which address it is for. */
export const AgentsLoading = () => {
  const params = useSearchParams();
  const view = readAgentsView({ ...Object.fromEntries(params), after: params.getAll("after") });

  return (
    <AgentsFrame view={view} changes={<LatestChangesSkeleton />}>
      <AgentListSkeleton hasEnded={view.hasEnded} />
    </AgentsFrame>
  );
};
