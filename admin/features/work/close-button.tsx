"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { DoneStatus } from "@/components/ui/done-status";
import { isClosed } from "@/features/work/describe-issue";
import type { IssueStatus } from "@/features/work/generated/enums";
import { useIssueEditor } from "@/features/work/issue-editor";

/** The one step most issues end with. The other statuses are under Details. */
export const CloseButton = () => {
  const { form, change } = useIssueEditor();
  const [closing, setClosing] = useState<boolean | null>(null);
  const [done, setDone] = useState<IssueStatus | null>(null);
  // Its words change when it is saved, and not twice when it is refused.
  const isOver = closing ?? isClosed(form.status);

  const press = async () => {
    const status = isOver ? "TODO" : "DONE";
    setDone(null);
    setClosing(isOver);
    if (await change("status", status)) setDone(status);
    setClosing(null);
  };

  return (
    <>
      {/* Not any more once another status was picked. */}
      <DoneStatus>{done === form.status && (done === "DONE" ? "Marked done" : "Moved to Todo")}</DoneStatus>
      <Button variant={isOver ? "secondary" : "primary"} onClick={press} isBusy={closing !== null}>
        {closing !== null ? "Saving…" : isOver ? "Reopen Issue" : "Mark Done"}
      </Button>
    </>
  );
};
