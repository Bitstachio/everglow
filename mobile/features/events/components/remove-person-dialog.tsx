import { Button } from "@/components/ui/button";
import { OptionRow } from "@/components/ui/option-row";
import { DialogCard } from "@/components/ui/dialog-card";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import type { MemberPhotos } from "../types";

type RemovePersonDialogProps = {
  name: string;
  /** Their frames on the roll, as the roll call counts them. */
  frameCount: number;
  /** Removing them settles a report on one of their frames, which goes either way (10.9). */
  reportedFrame?: boolean;
  /** Nobody can join a closed event, so there is no way back in. */
  eventClosed?: boolean;
  busy?: boolean;
  onConfirm: (photos: MemberPhotos) => void;
  onCancel: () => void;
};

/**
 * 11.4 Remove someone from the roll: what happens to their frames, then the
 * removal. The roll call and a report decision (10.9) both confirm here.
 */
export const RemovePersonDialog = ({
  name,
  frameCount,
  reportedFrame = false,
  eventClosed = false,
  busy = false,
  onConfirm,
  onCancel,
}: RemovePersonDialogProps) => {
  const { t } = useTranslation(["event", "common"]);
  const [photos, setPhotos] = useState<MemberPhotos>("KEEP");
  const firstName = name.split(" ")[0];
  const leaves = t(eventClosed ? "remove.bodyClosed" : "remove.body");
  const others = Math.max(frameCount - (reportedFrame ? 1 : 0), 0);

  return (
    <DialogCard
      edge={t("remove.edge", { name })}
      title={
        others === 0
          ? t("remove.title", { name: firstName })
          : reportedFrame
            ? t("remove.otherPhotos", { count: others })
            : t("remove.photos", { count: others })
      }
      body={
        others === 0
          ? reportedFrame
            ? t(eventClosed ? "remove.bodyReportedClosed" : "remove.bodyReported")
            : leaves
          : reportedFrame
            ? t("remove.reported")
            : undefined
      }
      actions={
        <>
          <Button
            title={t("remove.confirm", { name: firstName })}
            variant="danger"
            isLoading={busy}
            onPress={() => onConfirm(photos)}
          />
          <Button title={t("common:actions.cancel")} variant="secondary" disabled={busy} onPress={onCancel} />
        </>
      }
    >
      {others > 0 ? (
        <View className="mb-0.5">
          <View accessibilityRole="radiogroup">
            <OptionRow
              title={t("remove.keep", { count: others })}
              description={t("remove.keepBody", { count: others })}
              selected={photos === "KEEP"}
              onPress={() => setPhotos("KEEP")}
              disabled={busy}
            />
            <OptionRow
              title={t("remove.delete", { count: others })}
              description={t("remove.deleteBody", { count: others })}
              selected={photos === "DELETE"}
              onPress={() => setPhotos("DELETE")}
              disabled={busy}
            />
          </View>
          <Text className="mt-3 font-sans text-body text-text-2">{leaves}</Text>
        </View>
      ) : null}
    </DialogCard>
  );
};
