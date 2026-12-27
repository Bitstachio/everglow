"use client";

import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ChangeGroup } from "@/features/changes/change-group";
import { Consequences } from "@/features/changes/consequences";
import { useChange } from "@/features/changes/use-change";
import { endReview, restoreEvent, suspendEvent } from "@/features/events/actions";
import type { EventChange } from "@/features/events/event-changes";
import type { DecidableEvent } from "@/lib/api/events";

type EventActionsProps = {
  eventId: string;
  title: string;
  /** The event as the page shows it. */
  shown: Pick<
    DecidableEvent,
    "suspendedAt" | "underReviewAt" | "newestEventReportAt" | "lossIfRestored" | "lossIfReviewEnds" | "lossIfSuspended"
  >;
  suspension: EventChange;
  restoration: EventChange;
  reviewEnd: EventChange;
  /** The badges the buttons stand next to. */
  children?: ReactNode;
};

/** All in one, because the page changes under the dialog as soon as the event does. */
export const EventActions = ({ eventId, title, shown, children, ...changes }: EventActionsProps) => {
  // As it was when it was asked: the new page has other words and values while the dialog is still there.
  const { asking, place, ask, close, finish } = useChange<{
    what: "suspend" | "restore" | "review";
    change: EventChange;
    shown: EventActionsProps["shown"];
  }>();
  const isSuspended = shown.suspendedAt !== null;

  return (
    <ChangeGroup label="Event Status" place={place} className="flex flex-wrap items-center gap-2">
      {children}
      {shown.underReviewAt && !isSuspended && (
        <Button onClick={() => ask({ what: "review", change: changes.reviewEnd, shown })}>End Review</Button>
      )}
      {isSuspended ? (
        <Button onClick={() => ask({ what: "restore", change: changes.restoration, shown })}>Restore Event</Button>
      ) : (
        <Button variant="error" onClick={() => ask({ what: "suspend", change: changes.suspension, shown })}>
          Suspend Event
        </Button>
      )}
      {asking?.what === "suspend" && (
        <ConfirmDialog
          title="Suspend Event"
          about={`“${title}”`}
          finalWord={asking.change.finalWord}
          isOnlyDeletionFinal
          action="Suspend Event"
          variant="error"
          onConfirm={() =>
            finish(suspendEvent({ eventId, shown: { loss: asking.shown.lossIfSuspended } }), `“${title}” is suspended.`)
          }
          onClose={close}
        >
          <Consequences warnings={asking.change.warnings} texts={asking.change.consequences} />
        </ConfirmDialog>
      )}
      {asking?.what === "restore" && (
        <ConfirmDialog
          title="Restore Event"
          about={`“${title}”`}
          finalWord={asking.change.finalWord}
          isOnlyDeletionFinal
          action="Restore Event"
          variant={asking.change.finalWord ? "error" : "primary"}
          onConfirm={() => {
            const { suspendedAt, underReviewAt, newestEventReportAt, lossIfRestored: loss } = asking.shown;
            return finish(
              restoreEvent({ eventId, shown: { suspendedAt, underReviewAt, newestEventReportAt, loss } }),
              // Not what became of the review: the answer doesn't say, and the page does as soon as it is new.
              underReviewAt
                ? `“${title}” is restored. If a report about it is still open, it stays under review: decide that report next.`
                : `“${title}” is restored.`,
            );
          }}
          onClose={close}
        >
          <Consequences warnings={asking.change.warnings} texts={asking.change.consequences} />
        </ConfirmDialog>
      )}
      {asking?.what === "review" && (
        <ConfirmDialog
          title="End Review"
          about={`“${title}”`}
          finalWord={asking.change.finalWord}
          action="End Review"
          variant={asking.change.finalWord ? "error" : "primary"}
          onConfirm={() => {
            const { underReviewAt, lossIfReviewEnds: loss } = asking.shown;
            return finish(endReview({ eventId, shown: { underReviewAt, loss } }), `The review of “${title}” is over.`);
          }}
          onClose={close}
        >
          <Consequences warnings={asking.change.warnings} texts={asking.change.consequences} />
        </ConfirmDialog>
      )}
    </ChangeGroup>
  );
};
