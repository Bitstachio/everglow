import { AccountLink } from "@/features/accounts/account-link";
import { describeSubject } from "@/features/reports/describe-report";
import type { ReportListItem } from "@/lib/api/reports";

type Reported = Pick<ReportListItem, "targetType" | "reportedUserId" | "evidence">;

/**
 * The account a report leads to, or null once it is deleted. Who set an event's cover is only on the evidence, which
 * keeps the ID of a deleted account, but as a rule not its username.
 */
export const reportedAccountId = ({ targetType, reportedUserId, evidence }: Reported) => {
  if (targetType !== "EVENT") return reportedUserId;
  return evidence?.subjectUsername ? evidence.subjectUserId : null;
};

type ReportedAccountProps = { report: Reported; name?: string };

/** Who a report names, leading to their account. The evidence of a held report keeps the username of a deleted one. */
export const ReportedAccount = ({ report, name = describeSubject(report) }: ReportedAccountProps) => {
  const id = reportedAccountId(report);
  if (id) return <AccountLink id={id} name={name} />;
  return <span className="wrap-anywhere">{report.evidence?.subjectUsername ? `${name} (deleted)` : name}</span>;
};
