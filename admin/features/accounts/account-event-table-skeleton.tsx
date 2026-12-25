import { type Column, TableSkeleton } from "@/components/ui/table";

export const MIN_WIDTH = "min-w-160";

export const columns: Column[] = [
  { label: "Event", width: "w-[36%]" },
  { label: "Role", width: "w-[18%]" },
  { label: "Gallery", width: "w-[26%]" },
  { label: "Joined", width: "w-[20%]" },
];

export const AccountEventTableSkeleton = () => (
  <TableSkeleton label="Events" columns={columns} minWidth={MIN_WIDTH} rowHeight="h-6" />
);
