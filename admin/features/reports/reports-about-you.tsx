import { Note } from "@/components/ui/note";
import { TimeAgo } from "@/components/ui/time";
import { IF_NONE_CAN } from "@/features/changes/refusals";
import type { ReportAboutCaller } from "@/lib/api/reports";

/** A status that is newer than this dashboard counts as open: better handed over once too often than left. */
const isMaybeOpen = ({ status }: Pick<ReportAboutCaller, "status">) => status === "OPEN" || status === "UNKNOWN";

/**
 * Reports about the person looking, which another moderator has to handle. The API says only that they exist, so this
 * can't say more: who filed one, or why, would tell the person it is about. So would its legal limit, which the API
 * gives too, because only an intimate image has one. The note has to read the same whatever the reason is.
 */
export const ReportsAboutYou = ({ reports, now }: { reports: ReportAboutCaller[]; now: number }) => {
  if (reports.length === 0) return null;
  const handOver = reports.some(isMaybeOpen);

  return (
    <Note
      tone="amber"
      title={reports.length === 1 ? "1 Report Is About You" : `${reports.length} Reports Are About You`}
    >
      {handOver
        ? `Send the ID to another moderator today. You can’t open it yourself. ${IF_NONE_CAN}`
        : "Its details are left out here."}
      <ul className="mt-1.5 flex flex-col gap-1">
        {reports.map(({ id, status, createdAt }) => (
          <li key={id}>
            <span className="font-mono text-[13px] wrap-anywhere">{id}</span>
            {isMaybeOpen({ status }) ? " · Filed " : " · Closed, filed "}
            <span className="lowercase">
              <TimeAgo at={createdAt} now={now} />
            </span>
          </li>
        ))}
      </ul>
    </Note>
  );
};
