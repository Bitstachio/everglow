"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DetailsList } from "@/components/ui/details-list";
import { TextField } from "@/components/ui/field";
import { ChangeGroup } from "@/features/changes/change-group";
import { Consequences } from "@/features/changes/consequences";
import { useChange } from "@/features/changes/use-change";
import { editTitle, removeCover } from "@/features/events/actions";
import type { EventChange } from "@/features/events/event-changes";
import { titleProblem } from "@/features/events/event-title";

type EventContentProps = {
  eventId: string;
  title: string;
  /** Which cover the page is about. Null when the event has none. */
  coverVersion: string | null;
  titleEdit: EventChange;
  coverRemoval: EventChange;
};

/** What the page said when the dialog opened: it can change under the dialog. */
type Asking = { what: "title"; old: string; typed: string | null } | { what: "cover"; version: string };

/** The two things of an event's own that moderators can change. */
export const EventContent = ({ eventId, title, coverVersion, titleEdit, coverRemoval }: EventContentProps) => {
  const { asking, place, ask, close, finish } = useChange<Asking>();
  // Kept for when the dialog is opened again, because a refusal asks to reload first.
  const [typed, setTyped] = useState<string | null>(null);

  return (
    <Card title="Title and Cover" description="Fix the title or cover without taking the event down.">
      <ChangeGroup label="Title and Cover" place={place} className="flex flex-wrap items-center gap-2">
        <Button onClick={() => ask({ what: "title", old: title, typed })}>Edit Title</Button>
        {coverVersion ? (
          <Button onClick={() => ask({ what: "cover", version: coverVersion })}>Remove Cover</Button>
        ) : (
          <p className="text-gray-900">The event has no cover.</p>
        )}
      </ChangeGroup>
      {asking?.what === "title" && (
        <ConfirmDialog
          title="Edit Title"
          about={`“${asking.old}”`}
          finalWord={titleEdit.finalWord}
          action="Edit Title"
          onConfirm={async (fields) => {
            const next = String(fields.get("title")).trim();
            const problem = titleProblem(next, asking.old);
            if (problem) return { message: problem, next: "retry" };
            const refusal = await finish(
              editTitle({ eventId, title: next, shown: asking.old }),
              `The title is now “${next}”.`,
            );
            setTyped(refusal && next);
            return refusal;
          }}
          onClose={close}
        >
          <Consequences texts={titleEdit.consequences} />
          <DetailsList details={[{ label: "Old Title", value: asking.old }]} />
          <TextField label="New Title" name="title" defaultValue={asking.typed ?? asking.old} autoComplete="off" />
        </ConfirmDialog>
      )}
      {asking?.what === "cover" && (
        <ConfirmDialog
          title="Remove Cover"
          about={`“${title}”`}
          finalWord={coverRemoval.finalWord}
          action="Remove Cover"
          variant="error"
          onConfirm={() =>
            finish(removeCover({ eventId, coverVersion: asking.version }), `“${title}” has no cover now.`)
          }
          onClose={close}
        >
          <Consequences warnings={coverRemoval.warnings} texts={coverRemoval.consequences} />
        </ConfirmDialog>
      )}
    </Card>
  );
};
