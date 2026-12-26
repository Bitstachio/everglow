import { InviteCard, InviteCardBack } from "@/components/ui/invite-card";
import { type ReactNode } from "react";
import { useTranslation } from "react-i18next";

type EventInviteProps = {
  /** The roll's name. */
  title: string;
  /** Write the name large, on up to three lines: for a guest deciding whether to join. */
  leadName?: boolean;
  /** Who filled the invite in: the organizer's display name (Send the invite). */
  from?: string;
  /** When the roll is, formatted: "Sat, 7 Nov". */
  startsAt?: string;
  /** When the gallery ends, formatted: "Sat, 14 Nov". Left out, its row is too: a signed-out guest isn't told. */
  pickUpBy?: string;
  /** Which box is ticked: the participant or the viewer invite. The boxes show only with `onSelect`. */
  admits?: "participant" | "viewer";
  /** Sealed while a signed-out guest's invite loads, or can't: its back, with the flap shut and nothing written on it (06.3). */
  sealed?: boolean;
  /** The QR code, at the bottom right. */
  code?: ReactNode;
  /** A button at the foot of the paper (the organizer's Reset). */
  action?: ReactNode;
  /** A pencilled note under the boxes, with an arrow to the ticked one (the organizer's invite). */
  note?: string;
  /** Prints the boxes, to switch between the two invites (the organizer's invite). */
  onSelect?: (admits: "participant" | "viewer") => void;
  /** A `Stamp` on the paper's bottom right corner. */
  stamp?: ReactNode;
  /** `middle` for a returned invite: its stamp, large, in the paper's empty space. Default: corner. */
  stampAt?: "corner" | "middle";
  /** A returned invite: the paper dims, its stamp doesn't. */
  dimmed?: boolean;
  accessibilityLabel: string;
};

/**
 * A roll's invite: the kit's `InviteCard` filled in with the roll. The
 * printed parts are the lab's; the caller formats what is written in by hand.
 */
export const EventInvite = ({
  title,
  leadName,
  from,
  startsAt,
  pickUpBy,
  admits,
  sealed = false,
  code,
  note,
  action,
  onSelect,
  stamp,
  stampAt,
  dimmed,
  accessibilityLabel,
}: EventInviteProps) => {
  const { t } = useTranslation(["invite", "common"]);

  if (sealed) return <InviteCardBack stamp={stamp} accessibilityLabel={accessibilityLabel} />;

  return (
    <InviteCard
      fields={[
        { label: t("paper.name"), value: title, lead: leadName, maxLines: 3 },
        ...(from ? [{ label: t("paper.from"), value: from }] : []),
        { label: t("paper.date"), value: startsAt },
        ...(pickUpBy !== undefined ? [{ label: t("paper.pickUp"), value: pickUpBy }] : []),
      ]}
      options={
        onSelect && [
          {
            label: t("common:roles.participant"),
            checked: admits === "participant",
            onPress: () => onSelect("participant"),
          },
          { label: t("common:roles.viewer"), checked: admits === "viewer", onPress: () => onSelect("viewer") },
        ]
      }
      code={code}
      note={note}
      action={action}
      stamp={stamp}
      stampAt={stampAt}
      dimmed={dimmed}
      accessibilityLabel={accessibilityLabel}
    />
  );
};
