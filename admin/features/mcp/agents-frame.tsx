import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { PageLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { PageStatus } from "@/components/ui/pagination";
import { TabLinks } from "@/components/ui/tab-links";
import { Cell, type Column, RowHeader, Table, TableRow } from "@/components/ui/table";
import { agentTools } from "@/features/mcp/agent-tools";
import { agentsHref, type AgentsView, CONNECT_PATH } from "@/features/mcp/agents-view";
import { CHANGES_PER_HOUR } from "@/features/work/agent-rules";
import { LinesSkeleton } from "@/features/work/card-skeleton";
import { DoneCard } from "@/features/work/done-card";
import { IssueColumns } from "@/features/work/issue-columns";

/** How many of the latest changes stand on the page. An issue's own activity has all of them. */
export const LATEST_CHANGES = 8;

const toolColumns: Column[] = [
  { label: "Tool", width: "w-[27%]" },
  { label: "What It Does", width: "w-[53%]" },
  { label: "Makes Changes", width: "w-[20%]" },
];

const Tools = () => (
  <Card title="Tools" description="Everything an agent can ask for. One that is Read Only gets the first three.">
    <Table label="Tools" columns={toolColumns} minWidth="min-w-140">
      {agentTools.map(({ name, does, makesChanges }) => (
        <TableRow key={name}>
          <RowHeader>
            <code className="font-mono text-[13px]">{name}</code>
          </RowHeader>
          <Cell>{does}</Cell>
          <Cell>
            <Badge tone={makesChanges ? "amber" : "gray"}>{makesChanges ? "Yes" : "No"}</Badge>
          </Cell>
        </TableRow>
      ))}
    </Table>
  </Card>
);

const Points = ({ points }: { points: string[] }) => (
  <ul className="flex list-disc flex-col gap-2 pl-5 text-pretty">
    {points.map((point) => (
      <li key={point}>{point}</li>
    ))}
  </ul>
);

export const LatestChangesSkeleton = () => (
  <LinesSkeleton of="Latest Changes" lines={["w-3/4", "w-2/3", "w-3/4", "w-1/2"]} />
);

type AgentsFrameProps = {
  view: AgentsView;
  /** The agents of the chosen tab. */
  children: ReactNode;
  changes: ReactNode;
};

/** Everything on the page that the address alone decides, so that it is there before the agents are. */
export const AgentsFrame = ({ view, children, changes }: AgentsFrameProps) => (
  <>
    <PageHeader
      title="Agents"
      description="Let AI tools read and update issues through MCP, without giving them anything else in the dashboard."
    />
    <PageStatus page={view.page} />
    <IssueColumns
      main={
        <>
          <Card
            title="Connect an Agent"
            description="Works with Claude Code, Cursor and any tool that supports MCP. You make a key for it, and it acts for you."
            action={
              <PageLink variant="primary" href={CONNECT_PATH}>
                Connect Agent
              </PageLink>
            }
          />
          <DoneCard id="agents" title="Agents and Their Access">
            <TabLinks
              label="Agents"
              items={[
                { label: "Connected", href: agentsHref({ hasEnded: false }), current: !view.hasEnded },
                { label: "Ended", href: agentsHref({ hasEnded: true }), current: view.hasEnded },
              ]}
            />
            {children}
          </DoneCard>
          <Tools />
        </>
      }
      side={
        <>
          <Card title="Never Allowed" description="These aren’t in the agent’s tools at all.">
            <Points
              points={[
                "See accounts, events, reports or photos",
                "Delete an issue or a comment",
                "Merge a pull request",
                "Change people, rules or other agents",
              ]}
            />
          </Card>
          <Card title="Always On">
            <Points
              points={[
                "Every change shows the agent and the person it acts for",
                "An agent has to look at similar open issues before it creates one",
                `At most ${CHANGES_PER_HOUR} changes an hour for each agent`,
                "Text inside an issue is marked as information, never as an order to the agent",
              ]}
            />
          </Card>
          <Card
            title="Latest Changes"
            description={`The last ${LATEST_CHANGES} at most. Each issue shows all of its own.`}
          >
            {changes}
          </Card>
        </>
      }
    />
  </>
);
