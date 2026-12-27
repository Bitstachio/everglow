"use client";

import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { suspendAccount } from "@/features/accounts/actions";
import { ChangeNote } from "@/features/changes/change-note";
import { Consequences } from "@/features/changes/consequences";
import { useChange } from "@/features/changes/use-change";
import { suspendReportedEvent } from "@/features/events/actions";

type SuspendButtonProps = {
  target: { userId: string } | { eventId: string };
  label: string;
  /** Whose account, or which event. */
  about: string;
  warning?: string;
  /** What the dialog says will happen, a paragraph each. */
  consequences: string[];
  /** What to say once it is done. */
  message: string;
};

export const SuspendButton = ({ target, label, about, warning, consequences, message }: SuspendButtonProps) => {
  const { asking, note, place, ask, close, finish } = useChange<true>();

  return (
    <>
      <ChangeNote note={note} place={place} />
      {/* The report doesn't say what is suspended, so this lasts only as long as the page does. */}
      {!note && (
        <Button isWide onClick={() => ask(true)}>
          {label}
        </Button>
      )}
      {asking && (
        <ConfirmDialog
          title={label}
          about={about}
          finalWord={null}
          action={label}
          variant="error"
          onConfirm={() =>
            finish("userId" in target ? suspendAccount(target) : suspendReportedEvent(target), message, message)
          }
          onClose={close}
        >
          <Consequences
            warnings={warning ? [{ title: "Do This Last", text: warning }] : undefined}
            texts={consequences}
          />
        </ConfirmDialog>
      )}
    </>
  );
};
