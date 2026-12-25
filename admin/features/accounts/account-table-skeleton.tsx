import { type Column, TableSkeleton } from "@/components/ui/table";

export const MIN_WIDTH = "min-w-200";

export const columns: Column[] = [
  { label: "Account", width: "w-[34%]" },
  { label: "Status", width: "w-[24%]" },
  { label: "Events", width: "w-[10%]", align: "right" },
  { label: "Reports Received", width: "w-[16%]", align: "right" },
  { label: "Joined", width: "w-[16%]" },
];

export const AccountTableSkeleton = () => (
  <TableSkeleton label="Accounts" columns={columns} minWidth={MIN_WIDTH} rowHeight="h-10" />
);
