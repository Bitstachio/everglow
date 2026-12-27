import { type Column, TableSkeleton } from "@/components/ui/table";

export const MIN_WIDTH = "min-w-240";

export const columns: Column[] = [
  { label: "Event", width: "w-[28%]" },
  { label: "Status", width: "w-[19%]" },
  { label: "Members", width: "w-[11%]" },
  { label: "Storage", width: "w-[14%]" },
  { label: "Open Reports", width: "w-[12%]", align: "right" },
  { label: "Gallery Closes", width: "w-[16%]" },
];

export const EventTableSkeleton = () => (
  <TableSkeleton label="Events" columns={columns} minWidth={MIN_WIDTH} rowHeight="h-10" />
);
