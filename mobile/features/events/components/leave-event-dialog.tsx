import { Button } from "@/components/ui/button";
import { OptionRow } from "@/components/ui/option-row";
import { DialogCard } from "@/components/ui/dialog-card";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import { asksAboutPhotos } from "../lib/leave-event";
import type { MemberPhotos } from "../types";

type LeaveEventDialogProps = {
  rollTitle: string;
  /** Frames this member added. */
  frameCount: number;
  closed: boolean;
  photos: MemberPhotos;
  error: string | null;
  isLeaving: boolean;
  onChoose: (photos: MemberPhotos) => void;
  onConfirm: () => void;
  onStay: () => void;
};

/** What happens to the frames you added, then leave or stay. */
export const LeaveEventDialog = ({
  rollTitle,
  frameCount,
  closed,
  photos,
  error,
  isLeaving,
  onChoose,
  onConfirm,
  onStay,
}: LeaveEventDialogProps) => {
  const { t } = useTranslation("event");
  const asks = asksAboutPhotos(frameCount, closed);

  return (
    <DialogCard
      edge={asks ? t("leave.edge", { title: rollTitle }) : undefined}
      title={asks ? t("leave.photosTitle", { count: frameCount }) : t("leave.title", { title: rollTitle })}
      body={asks ? undefined : closed ? t("leave.bodyClosed") : t("leave.return")}
    >
      {asks ? (
        // As drawn (13.2): the choices sit right under the title, and the line about coming back has room below.
        <View className="-mt-2">
          <View accessibilityRole="radiogroup">
            <OptionRow
              title={t("leave.keep", { count: frameCount })}
              description={t("leave.keepBody", { count: frameCount })}
              selected={photos === "KEEP"}
              disabled={isLeaving}
              onPress={() => onChoose("KEEP")}
            />
            <OptionRow
              title={t("leave.take", { count: frameCount })}
              description={frameCount === 2 ? t("leave.takeBodyBoth") : t("leave.takeBody", { count: frameCount })}
              selected={photos === "DELETE"}
              disabled={isLeaving}
              onPress={() => onChoose("DELETE")}
            />
          </View>
          <Text className="mb-2 mt-3 font-sans text-body text-text-2">{t("leave.return")}</Text>
        </View>
      ) : null}
      {error ? (
        <Text accessibilityRole="alert" className="font-sans text-body text-pencil">
          {error}
        </Text>
      ) : null}
      <Button title={t("leave.confirm")} variant="danger" mark="⇥" onPress={onConfirm} isLoading={isLeaving} />
      <Button title={t("leave.cancel")} variant="secondary" mark="‹" onPress={onStay} disabled={isLeaving} />
    </DialogCard>
  );
};
