import { BottomSheet } from "@/components/ui/bottom-sheet/bottom-sheet";
import { OptionRow } from "@/components/ui/option-row";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import type { EventParticipantResponseDto } from "../types";

type GalleryFiltersSheetProps = {
  visible: boolean;
  participants: EventParticipantResponseDto[];
  currentUserId?: string;
  /** Selected uploader, or null for everyone. */
  selectedId: string | null;
  onClose: () => void;
  onSelect: (addedById: string | null) => void;
};

/**
 * Pick whose photos to show on the event gallery. Lists people who have visible
 * photos; "Everyone" clears the filter.
 */
export const GalleryFiltersSheet = ({
  visible,
  participants,
  currentUserId,
  selectedId,
  onClose,
  onSelect,
}: GalleryFiltersSheetProps) => {
  const { t } = useTranslation("event");
  const uploaders = participants
    .filter((participant) => participant.photoCount > 0)
    .sort((a, b) => {
      if (a.userId === currentUserId) return -1;
      if (b.userId === currentUserId) return 1;
      return (a.name || "").localeCompare(b.name || "");
    });

  return (
    <BottomSheet
      testID="gallery-filters-sheet"
      visible={visible}
      onClose={onClose}
      title={t("gallery.filter.sheetTitle")}
      dismissAccessibilityLabel={t("gallery.filter.dismiss")}
      closeAccessibilityLabel={t("gallery.filter.close")}
    >
      <View accessibilityRole="radiogroup" className="pb-2">
        <OptionRow
          title={t("gallery.filter.everyone")}
          selected={selectedId === null}
          onPress={() => {
            onSelect(null);
            onClose();
          }}
        />
        {uploaders.map((participant) => {
          const isYou = participant.userId === currentUserId;
          const name = participant.name || t("people.unknown");
          const title = isYou ? t("people.you", { name }) : name;
          return (
            <OptionRow
              key={participant.userId}
              title={title}
              description={t("gallery.filter.photos", { count: participant.photoCount })}
              selected={selectedId === participant.userId}
              accessibilityLabel={t("gallery.filter.personA11y", {
                name: title,
                count: participant.photoCount,
              })}
              onPress={() => {
                onSelect(participant.userId);
                onClose();
              }}
            />
          );
        })}
      </View>
    </BottomSheet>
  );
};
