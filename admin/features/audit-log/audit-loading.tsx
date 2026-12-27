"use client";

import { useSearchParams } from "next/navigation";
import { LoadedAtSkeleton } from "@/components/ui/loaded-at";
import { AuditFrame, SOMEONE } from "@/features/audit-log/audit-frame";
import { AuditTableSkeleton } from "@/features/audit-log/audit-table-skeleton";
import { readView } from "@/features/audit-log/audit-view";

/** Runs in the browser because Next.js doesn't tell a loading screen on the server which address it is for. */
export const AuditLoading = () => {
  const params = useSearchParams();
  const view = readView({ ...Object.fromEntries(params), after: params.getAll("after") });

  return (
    <AuditFrame view={view} who={SOMEONE} loadedAt={<LoadedAtSkeleton />}>
      <AuditTableSkeleton />
    </AuditFrame>
  );
};
