import type { Metadata } from "next";
import { Suspense } from "react";
import { LoadBoundary } from "@/components/ui/load-boundary";
import { LatestChanges } from "@/features/mcp/agent-changes-list";
import { AgentList } from "@/features/mcp/agent-list";
import { AgentListSkeleton } from "@/features/mcp/agent-list-skeleton";
import { AgentsFrame, LatestChangesSkeleton } from "@/features/mcp/agents-frame";
import { AGENTS_PATH, agentsHref, readAgentsView } from "@/features/mcp/agents-view";
import { TrackerDown } from "@/features/work/tracker-down";
import { requireWork } from "@/features/work/work-access";

export const metadata: Metadata = { title: "Agents" };

const AgentsPage = async ({ searchParams }: PageProps<"/agents">) => {
  const work = await requireWork();
  if (work.status === "down") return <TrackerDown reason={work.reason} path={AGENTS_PATH} />;
  const view = readAgentsView(await searchParams);

  return (
    <AgentsFrame
      view={view}
      changes={
        <LoadBoundary what="The latest changes">
          <Suspense fallback={<LatestChangesSkeleton />}>
            <LatestChanges actor={work.actor} />
          </Suspense>
        </LoadBoundary>
      }
    >
      <LoadBoundary key={agentsHref(view)} what="The agents">
        <Suspense fallback={<AgentListSkeleton hasEnded={view.hasEnded} />}>
          <AgentList actor={work.actor} view={view} />
        </Suspense>
      </LoadBoundary>
    </AgentsFrame>
  );
};

export default AgentsPage;
