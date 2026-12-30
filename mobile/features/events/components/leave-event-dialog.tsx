import { Button } from "@/components/ui/button";
import { OptionRow } from "@/components/ui/option-row";
import { DialogCard } from "@/components/ui/dialog-card";
import { MaxTextScale } from "@/constants/text-scale";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import type { InviteState } from "../lib/invite-status";
import { asksAboutPhotos } from "../lib/leave-event";
import type { MemberPhotos } from "../types";

type LeaveEventDialogProps = {
  rollTitle: string;
  /** Photos this member added. Null when that isn't known. */
  photoCount: number | null;
  /** Whether an invite would let them back in. */
  invite: InviteState;
  /** They created it, so it keeps one of their places until it ends (docs/event-quotas.md). */
  countsAsYours: boolean;
  photos: MemberPhotos;
  error: string | null;
  isLeaving: boolean;
  onChoose: (photos: MemberPhotos) => void;
  onConfirm: () => void;
  onStay: () => void;
};

const RETURN_KEYS = {
  open: "leave.return",
  onHold: "leave.returnOnHold",
  suspended: "leave.returnSuspended",
  ended: "leave.returnEnded",
  closed: "leave.bodyClosed",
} as const;

/** What happens to the frames you added, then leave or stay. */
export const LeaveEventDialog = ({
  rollTitle,
  photoCount,
  invite,
  countsAsYours,
  photos,
  error,
  isLeaving,
  onChoose,
  onConfirm,
  onStay,
}: LeaveEventDialogProps) => {
  const { t } = useTranslation("event");
  const asks = asksAboutPhotos(photoCount, invite === "closed");
  // The words for several fit an unknown number, without naming it.
  const count = photoCount ?? 2;
  const after = [t(RETURN_KEYS[invite]), countsAsYours ? t("leave.stillCounts") : null].filter(Boolean).join(" ");

  return (
    <DialogCard
      edge={asks ? t("leave.edge", { title: rollTitle }) : undefined}
      title={
        !asks
          ? t("leave.title", { title: rollTitle })
          : photoCount === null
            ? t("leave.photosTitleNoCount")
            : t("leave.photosTitle", { count })
      }
      titleMaxScale={MaxTextScale.bigName}
      body={asks ? undefined : after}
      actions={
        <>
          {error ? (
            <Text accessibilityRole="alert" className="font-sans text-body text-pencil">
              {error}
            </Text>
          ) : null}
          <Button title={t("leave.confirm")} variant="danger" onPress={onConfirm} isLoading={isLeaving} />
          <Button title={t("leave.cancel")} variant="secondary" onPress={onStay} disabled={isLeaving} />
        </>
      }
    >
      {asks ? (
        // As drawn (13.2): the choices sit right under the title, and the line about coming back has room below.
        <View className="-mt-2">
          <View accessibilityRole="radiogroup">
            <OptionRow
              title={t("leave.keep", { count })}
              description={t("leave.keepBody", { count })}
              selected={photos === "KEEP"}
              disabled={isLeaving}
              onPress={() => onChoose("KEEP")}
            />
            <OptionRow
              title={t("leave.take", { count })}
              description={
                photoCount === null
                  ? t("leave.takeBodyNoCount")
                  : photoCount === 2
                    ? t("leave.takeBodyBoth")
                    : t("leave.takeBody", { count })
              }
              selected={photos === "DELETE"}
              disabled={isLeaving}
              onPress={() => onChoose("DELETE")}
            />
          </View>
          <Text className="mt-3 font-sans text-body text-text-2">{after}</Text>
        </View>
      ) : null}
    </DialogCard>
  );
};
