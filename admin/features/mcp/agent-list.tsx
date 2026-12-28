import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { Pagination } from "@/components/ui/pagination";
import { Cell, RowHeader, Table, TableRow } from "@/components/ui/table";
import { EndTime, TimeAgo } from "@/components/ui/time";
import { AGENT_TABLE_WIDTH, connectedColumns, endedColumns } from "@/features/mcp/agent-list-skeleton";
import { agentsHref, type AgentsView } from "@/features/mcp/agents-view";
import { RevokeButton } from "@/features/mcp/revoke-button";
import type { Actor } from "@/features/work/access";
import { type Connection, listConnections } from "@/features/work/list-connections";
import { cursorOf } from "@/lib/list-page";
import { serverNow } from "@/lib/time";

const PAGE = 20;
const Small = ({ children }: { children: ReactNode }) => (
  <span className="text-[13px] leading-4.5 text-pretty text-gray-900">{children}</span>
);

const Stacked = ({ children }: { children: ReactNode }) => (
  <span className="flex flex-col items-start gap-0.5 wrap-anywhere">{children}</span>
);

/** Why an agent that is still connected can't do anything right now, and what ends that. */
const Stopped = ({ connection: { stopped, person } }: { connection: Connection }) => {
  if (stopped === "NOT_CONFIRMED") {
    return (
      <>
        <Badge tone="amber">Paused</Badge>
        <Small>Until {person.name} opens the dashboard</Small>
      </>
    );
  }
  if (stopped === "NO_ACCESS") {
    return (
      <>
        <Badge tone="red">No Access</Badge>
        <Small>{person.name} can’t use the issue tracker</Small>
      </>
    );
  }
};

const End = ({ connection: { revokedAt, revokedBy, expiresAt }, now }: { connection: Connection; now: number }) => (
  <Stacked>
    <span>{revokedAt ? `Revoked by ${revokedBy?.name}` : "Expired"}</span>
    <Small>
      <TimeAgo at={(revokedAt ?? expiresAt).toISOString()} now={now} />
    </Small>
  </Stacked>
);

type RowProps = { connection: Connection; hasEnded: boolean; now: number };

const AgentRow = ({ connection, hasEnded, now }: RowProps) => {
  const { id, label, canWrite, expiresAt, lastUsedAt, weekChanges } = connection;
  const name = `${label}, for ${connection.person.name}`;

  return (
    <TableRow>
      <RowHeader>
        <Stacked>
          <span className="font-medium">{connection.agent.name}</span>
          <Small>{name}</Small>
        </Stacked>
      </RowHeader>
      <Cell>
        <Stacked>
          <span>{canWrite ? "Read and Write" : "Read Only"}</span>
          {!hasEnded &&
            (connection.stopped ? (
              <Stopped connection={connection} />
            ) : (
              <Small>
                Until <EndTime at={expiresAt.toISOString()} />
              </Small>
            ))}
        </Stacked>
      </Cell>
      <Cell>{lastUsedAt ? <TimeAgo at={lastUsedAt.toISOString()} now={now} /> : "Never"}</Cell>
      {hasEnded ? (
        <Cell>
          <End connection={connection} now={now} />
        </Cell>
      ) : (
        <>
          <Cell align="right">{weekChanges}</Cell>
          <Cell>
            <RevokeButton id={id} name={`${connection.agent.name} on ${name}`} />
          </Cell>
        </>
      )}
    </TableRow>
  );
};

const NoAgents = ({ view }: { view: AgentsView }) => {
  // Agents are revoked and expire, so a page that had some can be empty later.
  if (view.page.number > 1) {
    return <EmptyState title="Nothing Left on This Page" description="The pages before it may still have agents." />;
  }
  return view.hasEnded ? (
    <EmptyState title="No Ended Agents" description="Agents that are revoked or expire are listed here." />
  ) : (
    <EmptyState title="No Agents Connected" description="Each one is listed here, with who it acts for." />
  );
};

/** One page of the agents this person sees. */
export const AgentList = async ({ actor, view }: { actor: Actor; view: AgentsView }) => {
  const { hasEnded, page } = view;
  const { connections, nextCursor } = await listConnections(actor, { hasEnded, limit: PAGE, cursor: cursorOf(page) });
  const now = serverNow();

  return (
    <>
      {connections.length ? (
        <Table
          label={hasEnded ? "Ended Agents" : "Connected Agents"}
          columns={hasEnded ? endedColumns : connectedColumns}
          minWidth={AGENT_TABLE_WIDTH}
        >
          {connections.map((connection) => (
            <AgentRow key={connection.id} connection={connection} hasEnded={hasEnded} now={now} />
          ))}
        </Table>
      ) : (
        <NoAgents view={view} />
      )}
      <Pagination
        label="Agent Pages"
        page={page}
        nextCursor={nextCursor}
        count={connections.length}
        nouns={["agent", "agents"]}
        hrefOf={(to) => agentsHref({ hasEnded, page: to })}
      />
    </>
  );
};
