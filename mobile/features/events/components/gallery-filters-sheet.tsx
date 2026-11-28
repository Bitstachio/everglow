import { BottomSheet } from "@/components/ui/bottom-sheet/bottom-sheet";
import { Button } from "@/components/ui/button";
import { FilterSheetRow } from "@/components/ui/filter-sheet-row";
import { OptionRow } from "@/components/ui/option-row";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ScrollView, View } from "react-native";
import type { GalleryFilters } from "../lib/gallery-filters";
import type { EventParticipantResponseDto } from "../types";

type GalleryFiltersSheetProps = {
  visible: boolean;
  draft: GalleryFilters;
  participants: EventParticipantResponseDto[];
  currentUserId?: string;
  onClose: () => void;
  onToggleAddedBy: (userId: string) => void;
  /** Replace the Added by draft (discard back to a snapshot, or clear). */
  onSetAddedBy: (userIds: string[]) => void;
  /** Clears only the Added by draft (this pane’s Reset). */
  onResetAddedBy: () => void;
  onReset: () => void;
  onApply: () => void;
};

type Panel = "root" | "addedBy";

const uploaderLabel = (
  participant: EventParticipantResponseDto,
  currentUserId: string | undefined,
  you: (name: string) => string,
  unknown: string,
) => {
  const name = participant.name || unknown;
  return participant.userId === currentUserId ? you(name) : name;
};

/**
 * Gallery Filter sheet: root options (Added by drills in; more later), then
 * Reset / Apply. The Added by pane mirrors that layout (list + Reset / Done).
 * Back (caret) discards edits in that pane and returns; Done keeps them.
 */
export const GalleryFiltersSheet = ({
  visible,
  draft,
  participants,
  currentUserId,
  onClose,
  onToggleAddedBy,
  onSetAddedBy,
  onResetAddedBy,
  onReset,
  onApply,
}: GalleryFiltersSheetProps) => {
  const { t } = useTranslation("event");
  const [panel, setPanel] = useState<Panel>("root");
  /** Added by ids when the pane opened — back restores this. */
  const [addedByBaseline, setAddedByBaseline] = useState<string[]>([]);

  useEffect(() => {
    if (!visible) setPanel("root");
  }, [visible]);

  const uploaders = participants
    .filter((participant) => participant.photoCount > 0)
    .sort((a, b) => {
      if (a.userId === currentUserId) return -1;
      if (b.userId === currentUserId) return 1;
      return (a.name || "").localeCompare(b.name || "");
    });

  const labelFor = (participant: EventParticipantResponseDto) =>
    uploaderLabel(
      participant,
      currentUserId,
      (name) => t("people.you", { name }),
      t("people.unknown"),
    );

  const addedBySummary = (() => {
    if (draft.addedByIds.length === 0) return t("gallery.filter.addedByAnyone");
    if (draft.addedByIds.length === 1) {
      const person = uploaders.find((participant) => participant.userId === draft.addedByIds[0]);
      return person ? labelFor(person) : t("gallery.filter.addedByCount", { count: 1 });
    }
    return t("gallery.filter.addedByCount", { count: draft.addedByIds.length });
  })();

  const openAddedBy = () => {
    setAddedByBaseline([...draft.addedByIds]);
    setPanel("addedBy");
  };

  const discardAddedBy = () => {
    onSetAddedBy(addedByBaseline);
    setPanel("root");
  };

  if (panel === "addedBy") {
    return (
      <BottomSheet
        testID="gallery-filters-added-by-sheet"
        visible={visible}
        onClose={onClose}
        onBack={discardAddedBy}
        backAccessibilityLabel={t("gallery.filter.addedByBack")}
        title={t("gallery.filter.addedBy")}
        dismissAccessibilityLabel={t("gallery.filter.dismiss")}
        closeAccessibilityLabel={t("gallery.filter.close")}
      >
        <ScrollView testID="gallery-filters-uploaders" style={{ maxHeight: 420 }} bounces={uploaders.length > 8}>
          {uploaders.map((participant, index) => {
            const label = labelFor(participant);
            return (
              <OptionRow
                key={participant.userId}
                multiple
                title={label}
                meta={t("gallery.filter.personCount", { count: participant.photoCount })}
                selected={draft.addedByIds.includes(participant.userId)}
                accessibilityLabel={t("gallery.filter.personA11y", {
                  name: label,
                  count: participant.photoCount,
                })}
                className={index === 0 ? "border-t-0" : undefined}
                onPress={() => onToggleAddedBy(participant.userId)}
              />
            );
          })}
        </ScrollView>

        <View className="flex-row gap-3">
          <Button
            title={t("gallery.filter.reset")}
            accessibilityLabel={t("gallery.filter.reset")}
            variant="secondary"
            onPress={onResetAddedBy}
            fullWidth={false}
            className="flex-1"
          />
          <Button
            title={t("gallery.filter.addedByDone")}
            accessibilityLabel={t("gallery.filter.addedByDone")}
            onPress={() => setPanel("root")}
            fullWidth={false}
            className="flex-1"
          />
        </View>
      </BottomSheet>
    );
  }

  return (
    <BottomSheet
      testID="gallery-filters-sheet"
      visible={visible}
      onClose={onClose}
      title={t("gallery.filter.sheetTitle")}
      dismissAccessibilityLabel={t("gallery.filter.dismiss")}
      closeAccessibilityLabel={t("gallery.filter.close")}
    >
      <FilterSheetRow
        label={t("gallery.filter.addedBy")}
        value={addedBySummary}
        onPress={openAddedBy}
      />

      <View className="flex-row gap-3">
        <Button
          title={t("gallery.filter.reset")}
          accessibilityLabel={t("gallery.filter.reset")}
          variant="secondary"
          onPress={onReset}
          fullWidth={false}
          className="flex-1"
        />
        <Button
          title={t("gallery.filter.apply")}
          accessibilityLabel={t("gallery.filter.apply")}
          onPress={onApply}
          fullWidth={false}
          className="flex-1"
        />
      </View>
    </BottomSheet>
  );
};
