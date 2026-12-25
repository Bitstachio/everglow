import { type Column, TableSkeleton } from "@/components/ui/table";
import type { AgentsView } from "@/features/mcp/agents-view";

/** With room for the names and the button. A phone scrolls the table sideways. */
export const AGENT_TABLE_WIDTH = "min-w-170";

const agent: Column = { label: "Agent", width: "w-[30%]" };
const access: Column = { label: "Access", width: "w-[24%]" };
const lastUsed: Column = { label: "Last Used", width: "w-[15%]" };

export const connectedColumns: Column[] = [
  agent,
  access,
  lastUsed,
  { label: "Changes in 7 Days", width: "w-[17%]", align: "right" },
  { label: "Action", width: "w-[14%]" },
];
export const endedColumns: Column[] = [agent, access, lastUsed, { label: "Ended", width: "w-[31%]" }];

export const AgentListSkeleton = ({ hasEnded }: Pick<AgentsView, "hasEnded">) => (
  <TableSkeleton
    label="Agents"
    columns={hasEnded ? endedColumns : connectedColumns}
    minWidth={AGENT_TABLE_WIDTH}
    rows={3}
    rowHeight="h-10"
  />
);
