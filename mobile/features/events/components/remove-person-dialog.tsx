import { Button } from "@/components/ui/button";
import { OptionRow } from "@/components/ui/option-row";
import { DialogCard } from "@/components/ui/dialog-card";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import type { InviteState } from "../lib/invite-status";
import type { MemberPhotos } from "../types";

/** What happens to them, and the way back in if there is one now. */
const bodyKeys = (joining: InviteState) => {
  if (joining === "open") return { leaves: "remove.body", reported: "remove.bodyReported" } as const;
  if (joining === "ended") return { leaves: "remove.bodyEnded", reported: "remove.bodyReportedEnded" } as const;
  if (joining === "closed") return { leaves: "remove.bodyClosed", reported: "remove.bodyReportedClosed" } as const;
  return { leaves: "remove.bodyOnHold", reported: "remove.bodyReportedOnHold" } as const;
};

type RemovePersonDialogProps = {
  name: string;
  /** Their photos in the event, as the people list counts them. Null when that isn't known. */
  photoCount: number | null;
  /** Removing them settles a report on one of their frames, which goes either way (10.9). */
  reportedFrame?: boolean;
  /** Whether people can join the event: People lists who to let back in only while they can. */
  joining?: InviteState;
  /** It's too late to delete their photos, so nothing is asked about them (docs/moderation.md §6). */
  photosStay?: boolean;
  busy?: boolean;
  /** The choice about their photos. Kept outside: the sheet mounts this again after another page was in front. */
  photos: MemberPhotos;
  onPickPhotos: (photos: MemberPhotos) => void;
  onConfirm: (photos: MemberPhotos) => void;
  onCancel: () => void;
};

/**
 * 11.4 Remove someone from the roll: what happens to their frames, then the
 * removal. The roll call and a report decision (10.9) both confirm here.
 */
export const RemovePersonDialog = ({
  name,
  photoCount,
  reportedFrame = false,
  joining = "open",
  photosStay = false,
  busy = false,
  photos,
  onPickPhotos,
  onConfirm,
  onCancel,
}: RemovePersonDialogProps) => {
  const { t } = useTranslation(["event", "common"]);
  const firstName = name.split(" ")[0];
  const body = bodyKeys(joining);
  const others = photoCount === null ? null : Math.max(photoCount - (reportedFrame ? 1 : 0), 0);
  // The words for several fit an unknown number, without naming it.
  const count = others ?? 2;
  const asks = others !== 0 && !photosStay;
  const leaves = t(reportedFrame ? body.reported : body.leaves);
  // Nobody sees the photos of a closed event any more, so there is nothing to say about them.
  const staying =
    others === 0 || joining === "closed"
      ? null
      : t(reportedFrame ? "remove.otherPhotosStay" : "remove.photosStay", { count });

  return (
    <DialogCard
      edge={t("remove.edge", { name })}
      title={
        !asks
          ? t("remove.title", { name: firstName })
          : reportedFrame
            ? others === null
              ? t("remove.otherPhotosNoCount")
              : t("remove.otherPhotos", { count })
            : others === null
              ? t("remove.photosNoCount")
              : t("remove.photos", { count })
      }
      body={!asks ? (staying ? `${leaves} ${staying}` : leaves) : reportedFrame ? t("remove.reported") : undefined}
      actions={
        <>
          <Button
            title={t("remove.confirm", { name: firstName })}
            variant="danger"
            isLoading={busy}
            // The number or a review can come in while the sheet is open: what isn't asked any more stays.
            onPress={() => onConfirm(asks ? photos : "KEEP")}
          />
          <Button title={t("common:actions.cancel")} variant="secondary" disabled={busy} onPress={onCancel} />
        </>
      }
    >
      {asks ? (
        <View className="mb-0.5">
          <View accessibilityRole="radiogroup">
            <OptionRow
              title={t("remove.keep", { count })}
              description={t("remove.keepBody", { count })}
              selected={photos === "KEEP"}
              onPress={() => onPickPhotos("KEEP")}
              disabled={busy}
            />
            <OptionRow
              title={t("remove.delete", { count })}
              description={others === null ? t("remove.deleteBodyNoCount") : t("remove.deleteBody", { count })}
              selected={photos === "DELETE"}
              onPress={() => onPickPhotos("DELETE")}
              disabled={busy}
            />
          </View>
          <Text className="mt-3 font-sans text-body text-text-2">{t(body.leaves)}</Text>
        </View>
      ) : null}
    </DialogCard>
  );
};
