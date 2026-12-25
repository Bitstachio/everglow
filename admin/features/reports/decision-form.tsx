"use client";

import { useEffect, useRef, useState } from "react";
import { Button, PageLink } from "@/components/ui/button";
import { ChoiceCards } from "@/components/ui/choice-cards";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Note } from "@/components/ui/note";
import { useToast } from "@/components/ui/toast";
import { NO_ANSWER } from "@/features/changes/refusals";
import { suspendReportedEvent } from "@/features/events/actions";
import { decideReport } from "@/features/reports/actions";
import type { Verdict } from "@/features/reports/verdicts";
import { whyNoAnswer } from "@/lib/no-answer";

type DecisionFormProps = {
  reportId: string;
  eventId: string | null;
  /** What the report is about, for the dialog. */
  about: string;
  verdicts: Verdict[];
  /** How it closed, once it has. */
  closing: string | null;
  /** Whether a review of the event can go on after this, for someone to end. */
  leavesReview?: boolean;
};

const send = (verdict: Verdict, fields: FormData, { reportId, eventId }: DecisionFormProps) => {
  switch (verdict.value) {
    case "SUSPEND_EVENT":
      return suspendReportedEvent({ eventId: eventId ?? "" });
    case "REMOVE_MEMBER":
      return decideReport({
        reportId,
        action: verdict.value,
        photos: fields.get("photos") === "DELETE" ? "DELETE" : "KEEP",
      });
    case "DISMISS":
      return decideReport({
        reportId,
        action: verdict.value,
        shown: verdict.shown ?? { loss: null, newestTargetReportAt: null },
      });
    default:
      return decideReport({ reportId, action: verdict.value });
  }
};

/** Red for what takes something from people, as a dismissal does when photos go with it. */
const variantOf = ({ value, finalWord }: Verdict) =>
  value === "UPHOLD" || (value === "DISMISS" && !finalWord) ? "primary" : "error";

export const DecisionForm = (props: DecisionFormProps) => {
  const { about, verdicts, closing, eventId, leavesReview = false } = props;
  const toast = useToast();
  const [chosen, setChosen] = useState(verdicts[0]?.value);
  // The verdict itself, not only that the dialog is open: the page updates under it, and a report someone else closed
  // has no verdicts left while the dialog still has to say so.
  const [asking, setAsking] = useState<Verdict | null>(null);
  const [otherPhotos, setOtherPhotos] = useState<"KEEP" | "DELETE">("KEEP");
  const result = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(closing === null);
  const verdict = verdicts.find(({ value }) => value === chosen) ?? verdicts[0];

  useEffect(() => {
    if (closing === null || asking || !wasOpen.current) return;
    // The button that had the focus went away with the decision.
    wasOpen.current = false;
    result.current?.focus();
  }, [closing, asking]);

  const ask = (next: Verdict) => {
    setOtherPhotos(next.otherPhotos?.initial ?? "KEEP");
    setAsking(next);
  };

  return (
    <>
      {closing === null && verdict ? (
        <div className="flex flex-col gap-5">
          <ChoiceCards label="Verdict" name="verdict" choices={verdicts} value={verdict.value} onChange={setChosen} />
          <Button size="large" isWide variant={variantOf(verdict)} onClick={() => ask(verdict)}>
            {verdict.label}
          </Button>
        </div>
      ) : (
        <div ref={result} tabIndex={-1} className="flex flex-col gap-3 outline-none">
          <Note tone="green" title="Report Closed">
            {closing}
          </Note>
          {leavesReview && eventId && (
            <Note title="Review" action={<PageLink href={`/events/${eventId}`}>View Event</PageLink>}>
              If the event is still under review, end that on its page.
            </Note>
          )}
          <PageLink size="large" isWide href="/reports">
            Back to Reports
          </PageLink>
        </div>
      )}
      {asking && (
        <ConfirmDialog
          title={asking.label}
          about={about}
          action={asking.label}
          variant={variantOf(asking)}
          finalWord={asking.finalWord ?? (otherPhotos === "DELETE" ? (asking.otherPhotos?.finalWord ?? null) : null)}
          // An organizer can lift the ban.
          isOnlyDeletionFinal={asking.value === "REMOVE_MEMBER"}
          onConfirm={async (fields) => {
            // The browser can lose the answer on the way, after the change was made.
            const refusal = await send(asking, fields, props).catch((error: unknown) => NO_ANSWER[whyNoAnswer(error)]);
            if (!refusal) toast({ message: asking.done });
            return refusal;
          }}
          onClose={() => setAsking(null)}
        >
          {asking.warning && (
            <Note tone="amber" title={asking.warning.title}>
              {asking.warning.text}
            </Note>
          )}
          {asking.consequences.map((text) => (
            <p key={text}>{text}</p>
          ))}
          {asking.otherPhotos && (
            <ChoiceCards
              label="Their Other Photos in This Event"
              isLabelShown
              name="photos"
              value={otherPhotos}
              onChange={setOtherPhotos}
              choices={[
                {
                  value: "KEEP",
                  label: "Keep Photos",
                  description: "They stay in the event. Open reports on them stay open.",
                },
                {
                  value: "DELETE",
                  label: "Delete Photos",
                  description:
                    "All of them are deleted for good, and open reports on them close as upheld, except those for child safety.",
                },
              ]}
            />
          )}
        </ConfirmDialog>
      )}
    </>
  );
};
