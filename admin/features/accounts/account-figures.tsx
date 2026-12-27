import Link from "next/link";
import { StatRow, StatTile } from "@/components/charts/stat-tile";
import { describeReports, isOwn } from "@/features/accounts/describe-account";
import type { Account } from "@/lib/api/accounts";
import { formatCount } from "@/lib/format-count";

type ReportsLinkProps = { filter: string; reports: Account["reportsReceived"]; children: string };

const upheldAside = ({ upheld }: Account["reportsReceived"], tone: "bad" | "plain") =>
  upheld > 0 ? { text: `${formatCount(upheld)} upheld`, tone } : undefined;

/** To its open reports while it has some. They can also be with the organizers, which the page says when it finds none. */
const ReportsLink = ({ filter, reports, children }: ReportsLinkProps) =>
  reports.total > 0 && (
    <Link
      href={`/reports?${reports.open > 0 ? "" : "tab=closed&"}${filter}`}
      prefetch={false}
      className="font-medium whitespace-nowrap text-gray-1000 underline"
    >
      {children}
    </Link>
  );

/** How much the account is in, and what was said by and about it. */
export const AccountFigures = ({ account }: { account: Account }) => {
  const { id, eventCount, events, reportsReceived, reportsFiled } = account;
  // Only known when all of its events are here.
  const organized = events.nextCursor
    ? 0
    : events.items.filter(({ accessLevel }) => accessLevel === "ORGANIZER").length;

  return (
    <StatRow>
      <StatTile
        label="Events"
        value={formatCount(eventCount)}
        aside={organized > 0 ? { text: `${formatCount(organized)} organized` } : undefined}
      >
        Including closed ones.
      </StatTile>
      <StatTile
        label="Reports Received"
        value={formatCount(reportsReceived.total)}
        aside={upheldAside(reportsReceived, "bad")}
      >
        {describeReports(reportsReceived) || "About this account or its photos."}{" "}
        {/* The list never has the reports about the person looking. */}
        {!isOwn(account) && (
          <ReportsLink filter={`about=${id}`} reports={reportsReceived}>
            View Reports Received
          </ReportsLink>
        )}
      </StatTile>
      <StatTile
        label="Reports Filed"
        value={formatCount(reportsFiled.total)}
        aside={upheldAside(reportsFiled, "plain")}
      >
        {isOwn(account) ? "Reports you sent." : "Not counting any about you."} {describeReports(reportsFiled)}{" "}
        <ReportsLink filter={`by=${id}`} reports={reportsFiled}>
          View Reports Filed
        </ReportsLink>
      </StatTile>
    </StatRow>
  );
};
