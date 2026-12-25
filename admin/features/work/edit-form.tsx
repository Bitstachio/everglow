import { type FormEvent, type ReactNode, type Ref, useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";

type EditFormProps = {
  ref?: Ref<HTMLFormElement>;
  /** What is being edited, for the dialog that asks before a change is thrown away. */
  about: string;
  /** Between the fields. */
  className: string;
  isBusy: boolean;
  /** Whether cancelling would throw something away. */
  hasDraft: boolean;
  onSubmit: (event: FormEvent) => void;
  onCancel: () => void;
  children: ReactNode;
};

/** A form that edits something, with its buttons. Cancel asks first when there is something to lose. */
export const EditForm = (props: EditFormProps) => {
  const { ref, about, className, isBusy, hasDraft, onSubmit, onCancel, children } = props;
  const [isAsking, setIsAsking] = useState(false);

  return (
    <>
      <form ref={ref} onSubmit={onSubmit} className={className}>
        {children}
        <div className="flex flex-wrap justify-end gap-2">
          <Button onClick={() => (hasDraft ? setIsAsking(true) : onCancel())} disabled={isBusy}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" isBusy={isBusy}>
            {isBusy ? "Saving…" : "Save Changes"}
          </Button>
        </div>
      </form>
      {/* Beside the form, because the dialog has one of its own, and a form can't be inside another. */}
      {isAsking && (
        <ConfirmDialog
          title="Discard Changes"
          about={about}
          finalWord={null}
          action="Discard Changes"
          variant="error"
          onConfirm={async () => {
            onCancel();
            return null;
          }}
          onClose={() => setIsAsking(false)}
        >
          <p>What you changed here is deleted. This can’t be undone.</p>
        </ConfirmDialog>
      )}
    </>
  );
};
