"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { ChoiceCards } from "@/components/ui/choice-cards";
import { ConfirmDialog, type Refusal } from "@/components/ui/confirm-dialog";
import { deleteAccount } from "@/features/accounts/actions";
import { Consequences } from "@/features/changes/consequences";
import { UNCERTAIN } from "@/features/changes/refusals";
import type { useChange } from "@/features/changes/use-change";
import type { PhotoChoice } from "@/lib/api/account-deletion";

type DeleteAccountDialogProps = {
  userId: string;
  person: string;
  /** What will happen, a paragraph each. */
  texts: string[];
  finalWord: string;
  finish: ReturnType<typeof useChange>["finish"];
  onClose: () => void;
};

/** Sending it again is safe, also when it finished after all, so nobody has to reload and choose again. */
const UNFINISHED: Refusal = {
  message: "The deletion may not have finished. Try again: it goes on where it stopped.",
  next: "retry",
};

/** For someone who asked for it by email. What happens to their photos is their choice, so none is made for them. */
export const DeleteAccountDialog = ({
  userId,
  person,
  texts,
  finalWord,
  finish,
  onClose,
}: DeleteAccountDialogProps) => {
  const router = useRouter();
  const [photos, setPhotos] = useState<PhotoChoice | null>(null);
  /** The first choice counts, so it can't change from the moment it is sent, unless that was clearly refused. */
  const [isLocked, setIsLocked] = useState(false);

  return (
    <ConfirmDialog
      title="Delete Account"
      about={person}
      finalWord={finalWord}
      isReady={photos !== null}
      action="Delete Account"
      variant="error"
      onConfirm={async () => {
        if (!photos) return null;
        const isFirstTry = !isLocked;
        setIsLocked(true);
        const refusal = await finish(deleteAccount({ userId, photos }), "The account is being deleted.");
        // This page is gone with the account, so Back shouldn't lead to it either.
        if (!refusal) router.replace("/accounts");
        if (refusal?.message === UNCERTAIN.message) return UNFINISHED;
        if (refusal && isFirstTry) setIsLocked(false);
        return refusal;
      }}
      onClose={onClose}
    >
      <Consequences
        warnings={[
          {
            title: "Check Who Is Asking",
            text: "Only after they confirmed it from the email address they sign in with.",
          },
        ]}
        texts={texts}
      />
      <ChoiceCards
        label="What They Want for Their Photos"
        isLabelShown
        name="photos"
        isLocked={isLocked}
        value={photos}
        onChange={setPhotos}
        choices={[
          {
            value: "KEEP",
            label: "Keep Their Photos in Events",
            description: "They stay for the others in those events, without their name.",
          },
          {
            value: "DELETE",
            label: "Delete Their Photos Everywhere",
            description: "Every photo they added goes, from every event.",
          },
        ]}
      />
    </ConfirmDialog>
  );
};
