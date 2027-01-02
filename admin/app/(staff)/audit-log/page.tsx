import type { Metadata } from "next";
import { Suspense } from "react";
import { LoadBoundary } from "@/components/ui/load-boundary";
import { LoadedAtWhenReady } from "@/components/ui/loaded-at-when-ready";
import { AuditFrame, SOMEONE } from "@/features/audit-log/audit-frame";
import { staffNameOf } from "@/features/audit-log/audit-person";
import { AuditTable } from "@/features/audit-log/audit-table";
import { AuditTableSkeleton } from "@/features/audit-log/audit-table-skeleton";
import { readView, viewFilters, viewHref } from "@/features/audit-log/audit-view";
import { type AuditPage, listAuditLog } from "@/lib/api/audit-log";
import { requireStaff } from "@/lib/auth/staff";
import { serverNow } from "@/lib/time";

export const metadata: Metadata = { title: "Audit Log" };

const ActorName = async ({ entries, staffId, actorId }: ActorNameProps) => {
  if (actorId === staffId) return "you";
  const page = await entries.catch(() => null);
  const actor = page?.items[0]?.actor;
  return actor ? staffNameOf(actor) : SOMEONE;
};

type ActorNameProps = { entries: Promise<AuditPage>; staffId: string; actorId: string | null };

const AuditLogPage = async ({ searchParams }: PageProps<"/audit-log">) => {
  const { id: staffId } = await requireStaff();
  const view = readView(await searchParams);
  // A new key for each view, so the old entries never stand under new filters while they load.
  const key = viewHref(view);
  const entries = listAuditLog(viewFilters(view, serverNow()));

  return (
    <AuditFrame
      view={view}
      who={
        <Suspense key={key} fallback={SOMEONE}>
          <ActorName entries={entries} staffId={staffId} actorId={view.actorId} />
        </Suspense>
      }
      loadedAt={<LoadedAtWhenReady key={key} data={entries} />}
    >
      <LoadBoundary key={key} what="The audit log">
        <Suspense fallback={<AuditTableSkeleton />}>
          <AuditTable entries={entries} view={view} />
        </Suspense>
      </LoadBoundary>
    </AuditFrame>
  );
};

export default AuditLogPage;
