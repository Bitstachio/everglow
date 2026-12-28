"use client";

import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { liftSuspension, suspendAccount } from "@/features/accounts/actions";
import { DeleteAccountDialog } from "@/features/accounts/delete-account-dialog";
import { ChangeGroup } from "@/features/changes/change-group";
import { Consequences } from "@/features/changes/consequences";
import { useChange } from "@/features/changes/use-change";

type AccountActionsProps = {
  userId: string;
  /** As the page shows it. */
  suspendedAt: string | null;
  /** Whose account, for the dialogs. */
  person: string;
  /** The same in short, to start a sentence. */
  name: string;
  /** What each dialog says will happen, a paragraph each. */
  suspension: string[];
  lifting: string[];
  /** Null when the account is being deleted already. */
  deletion: { texts: string[]; finalWord: string } | null;
  /** The badge the buttons stand next to. */
  children?: ReactNode;
};

/** All in one, because the page changes under the dialog as soon as the account does. */
export const AccountActions = ({
  userId,
  suspendedAt,
  person,
  name,
  suspension,
  lifting,
  deletion,
  children,
}: AccountActionsProps) => {
  const { asking, place, ask, close, finish } = useChange<"suspend" | "delete" | { suspendedAt: string }>();

  return (
    <ChangeGroup label="Account Status" place={place} className="flex flex-wrap items-center gap-2">
      {children}
      {suspendedAt ? (
        <Button onClick={() => ask({ suspendedAt })}>Lift Suspension</Button>
      ) : (
        <Button variant="error" onClick={() => ask("suspend")}>
          Suspend Account
        </Button>
      )}
      {deletion && (
        <Button variant="error" onClick={() => ask("delete")}>
          Delete Account
        </Button>
      )}
      {asking === "suspend" && (
        <ConfirmDialog
          title="Suspend Account"
          about={person}
          finalWord={null}
          action="Suspend Account"
          variant="error"
          onConfirm={() => finish(suspendAccount({ userId }), `${name} is suspended.`)}
          onClose={close}
        >
          <Consequences texts={suspension} />
        </ConfirmDialog>
      )}
      {asking === "delete" && deletion && (
        <DeleteAccountDialog userId={userId} person={person} {...deletion} finish={finish} onClose={close} />
      )}
      {asking && typeof asking === "object" && (
        <ConfirmDialog
          title="Lift Suspension"
          about={person}
          finalWord={null}
          action="Lift Suspension"
          onConfirm={() =>
            finish(liftSuspension({ userId, suspendedAt: asking.suspendedAt }), `${name} is no longer suspended.`)
          }
          onClose={close}
        >
          <Consequences texts={lifting} />
        </ConfirmDialog>
      )}
    </ChangeGroup>
  );
};
