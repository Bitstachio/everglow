import { type Column, TableSkeleton } from "@/components/ui/table";
import type { Tab } from "@/features/reports/report-view";

export const MIN_WIDTH = "min-w-235";

const columns = ([why, when, time]: [string, string, string]): Column[] => [
  { label: "Report", width: "w-[25%]" },
  { label: "Event", width: "w-[20%]" },
  { label: why, width: "w-[28%]" },
  { label: when, width: "w-[12%]" },
  { label: time, width: "w-[15%]", align: "right" },
];

/** They differ by tab, and are here so that the page can show them before its reports. */
export const columnsOf: Record<Tab, Column[]> = {
  platform: columns(["Why It’s Here", "Filed", "Time Left"]),
  organizers: columns(["Why It’s Here", "Filed", "Moves to You In"]),
  closed: columns(["What Happened", "Closed", "Outcome"]),
};

export const ReportTableSkeleton = ({ tab }: { tab: Tab }) => (
  <TableSkeleton label="Reports" columns={columnsOf[tab]} minWidth={MIN_WIDTH} rowHeight="h-12.5" />
);
