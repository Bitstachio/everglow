import { Card } from "@/components/ui/card";
import { EMPTY_EVENT_GOES } from "@/features/events/empty-event";
import { SuspendButton } from "@/features/reports/suspend-button";
import { suspendEvent, verdictsFor } from "@/features/reports/verdicts";
import type { Report } from "@/lib/api/reports";

/** Whose account the report leads to. A cover's owner is only on its evidence, and a deleted account is nowhere. */
const accountOf = ({ targetType, reportedUserId, evidence }: Report) =>
  targetType === "EVENT" ? (evidence?.subjectUserId ?? null) : reportedUserId;

const DECIDE_FIRST = "Decide this report first. It stays open if you suspend the account now.";

const warningFor = ({ status, targetType, reason }: Report) => {
  if (status !== "OPEN") return undefined;
  // A suspension hides the picture, but only a decision removes it and every copy.
  if (targetType === "MEMBER" && reason === "NON_CONSENSUAL_INTIMATE_IMAGE") return DECIDE_FIRST;
  if (targetType !== "PHOTO") return undefined;
  return reason === "CHILD_SAFETY"
    ? "Report it, record the number and remove the member with their photos first. This report stays open if you suspend the account now."
    : DECIDE_FIRST;
};

const isUpheldAfterwards = ({ status, targetType, reason }: Report) =>
  status === "OPEN" && targetType === "MEMBER" && reason === "CHILD_SAFETY";

export const GoFurther = ({ report, now }: { report: Report; now: number }) => {
  const userId = accountOf(report);
  const username = report.evidence?.subjectUsername;
  // The decision card already has it for an open report about the event.
  const isEventAVerdict =
    report.status === "OPEN" && verdictsFor(report, now).some(({ value }) => value === "SUSPEND_EVENT");
  const eventId = isEventAVerdict ? null : report.eventId;
  if (!userId && !eventId) return null;

  return (
    <Card
      title="Go Further"
      description={
        report.targetType === "PHOTO" ? "When removing one photo isn’t enough." : "When this event isn’t all of it."
      }
    >
      <div className="flex flex-col gap-2">
        {userId && (
          <SuspendButton
            target={{ userId }}
            label={username ? `Suspend @${username}` : "Suspend Account"}
            about={username ? `@${username}` : "The account this report leads to"}
            warning={warningFor(report)}
            consequences={[
              `${username ? `@${username}` : "This account"} can’t do anything on Everglow any more but read and delete their own account. The events they organize alone are suspended too.`,
              "Open reports about them as a member close as upheld, except those for child safety or of their profile picture as an intimate image. Reports on their photos stay open.",
              ...(isUpheldAfterwards(report) ? ["This report stays open. Uphold it afterwards."] : []),
              EMPTY_EVENT_GOES,
              "A moderator can lift the suspension on the account’s page.",
            ]}
            message={`${username ? `@${username}` : "The account"} is suspended.`}
          />
        )}
        {eventId && (
          <SuspendButton
            target={{ eventId }}
            label="Suspend Event"
            about={`“${report.eventTitle}”`}
            consequences={suspendEvent(report).consequences}
            message={`“${report.eventTitle}” is suspended.`}
          />
        )}
      </div>
      {userId && (
        <p className="text-[13px] leading-4.5 text-pretty text-gray-900">
          Suspending an account also suspends the events it organizes alone.
        </p>
      )}
    </Card>
  );
};
