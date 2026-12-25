import { type Column, TableSkeleton } from "@/components/ui/table";

export const MIN_WIDTH = "min-w-240";

export const columns: Column[] = [
  { label: "Action", width: "w-[28%]" },
  { label: "Moderator", width: "w-[16%]" },
  { label: "About", width: "w-[20%]" },
  { label: "ID", width: "w-[14%]" },
  { label: "Time", width: "w-[22%]", align: "right" },
];

export const AuditTableSkeleton = () => (
  <TableSkeleton label="Audit Log" columns={columns} minWidth={MIN_WIDTH} rowHeight="h-11" />
);
