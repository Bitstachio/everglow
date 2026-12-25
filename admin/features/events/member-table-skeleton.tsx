import { type Column, TableSkeleton } from "@/components/ui/table";

export const MIN_WIDTH = "min-w-150";

export const columns: Column[] = [
  { label: "Member", width: "w-[42%]" },
  { label: "Role", width: "w-[36%]" },
  { label: "Joined", width: "w-[22%]" },
];

export const MemberTableSkeleton = () => (
  <TableSkeleton label="Members" columns={columns} minWidth={MIN_WIDTH} rowHeight="h-10" />
);
