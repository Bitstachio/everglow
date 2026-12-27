import { Timeline } from "@/components/ui/timeline";
import { LATEST_CHANGES } from "@/features/mcp/agents-frame";
import type { Actor } from "@/features/work/access";
import { describeActor, issueHref } from "@/features/work/describe-issue";
import type { ActivityKind } from "@/features/work/generated/enums";
import { listAgentChanges } from "@/features/work/list-connections";
import { serverNow } from "@/lib/time";

const describe = (kind: ActivityKind, key: string) => {
  if (kind === "CREATED") return `Created ${key}`;
  if (kind === "COMMENTED") return `Commented on ${key}`;
  return kind === "COMMENT_EDITED" ? `Edited a comment on ${key}` : `Changed ${key}`;
};

export const LatestChanges = async ({ actor }: { actor: Actor }) => {
  const changes = await listAgentChanges(actor, LATEST_CHANGES);
  if (!changes.length) return <p className="text-gray-900">No agent has changed anything yet.</p>;
  return (
    <Timeline
      agoFrom={serverNow()}
      entries={changes.map(({ kind, createdAt, issueKey, agent, person }) => ({
        at: createdAt.toISOString(),
        title: describe(kind, issueKey),
        href: issueHref(issueKey),
        description: describeActor(agent, person),
      }))}
    />
  );
};
