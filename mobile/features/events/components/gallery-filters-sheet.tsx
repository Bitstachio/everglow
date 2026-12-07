import { BottomSheet } from "@/components/ui/bottom-sheet/bottom-sheet";
import { Button } from "@/components/ui/button";
import { FilterSheetRow } from "@/components/ui/filter-sheet-row";
import { OptionRow } from "@/components/ui/option-row";
import { formatDate } from "@/lib/format-date";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ScrollView, View } from "react-native";
import {
  galleryRelativeDay,
  galleryUploadDayList,
  galleryUploadedDay,
  isEveryoneAddedBySelected,
  type GalleryFilters,
  type GalleryUploadDays,
} from "../lib/gallery-filters";
import type { EventParticipantResponseDto } from "../types";
import { parseFilterDay } from "../utils";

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
  /** The days photos can have been added on; null hides Upload date. */
  uploadDays: GalleryUploadDays | null;
  now: Date;
  /** One upload day (YYYY-MM-DD), or null for any time. */
  onChangeUploadedDay: (day: string | null) => void;
  onReset: () => void;
  onApply: () => void;
};

type Panel = "root" | "addedBy" | "day";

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
 * Gallery Filter sheet: Added by (nested checklist) and Upload date (nested
 * single choice). Root Reset / Apply match home; Added by Done keeps pane
 * edits, Back restores the snapshot from when the pane opened. Upload date
 * lists Any time, then each day photos could have been added on, the most
 * recent first; choosing one joins the draft and goes back to the filters.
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
  uploadDays,
  now,
  onChangeUploadedDay,
  onReset,
  onApply,
}: GalleryFiltersSheetProps) => {
  const { t } = useTranslation("event");
  const [panel, setPanel] = useState<Panel>("root");
  /** Added by ids when the pane opened — back restores this. */
  const [addedByBaseline, setAddedByBaseline] = useState<string[]>([]);

  // Back to the root pane when the sheet closes.
  if (!visible && panel !== "root") setPanel("root");

  const uploaders = participants
    .filter((participant) => participant.photoCount > 0)
    .sort((a, b) => {
      if (a.userId === currentUserId) return -1;
      if (b.userId === currentUserId) return 1;
      return (a.name || "").localeCompare(b.name || "");
    });
  const labelFor = (participant: EventParticipantResponseDto) =>
    uploaderLabel(participant, currentUserId, (name) => t("people.you", { name }), t("people.unknown"));

  const addedBySummary = (() => {
    if (isEveryoneAddedBySelected(draft.addedByIds)) return t("gallery.filter.addedByEveryone");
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

  const uploadedDay = galleryUploadedDay(draft);
  /** "Today", "Yesterday", or the date; null is Any time. */
  const dayTitle = (day: string | null) => {
    if (day === null) return t("gallery.filter.anyTime");
    const relative = galleryRelativeDay(day, now);
    if (relative === "today") return t("gallery.filter.today");
    if (relative === "yesterday") return t("gallery.filter.yesterday");
    return formatDate(parseFilterDay(day), now);
  };

  if (panel === "day" && uploadDays) {
    const days = [null, ...galleryUploadDayList(uploadDays)];
    return (
      <BottomSheet
        testID="gallery-filters-day-sheet"
        visible={visible}
        onClose={onClose}
        onBack={() => setPanel("root")}
        backAccessibilityLabel={t("gallery.filter.dayBack")}
        kind="task"
        title={t("gallery.filter.uploaded")}
        dismissAccessibilityLabel={t("gallery.filter.dismiss")}
      >
        <ScrollView testID="gallery-filters-days" style={{ maxHeight: 420 }} bounces={days.length > 8}>
          <View accessibilityRole="radiogroup">
            {days.map((day, index) => (
              <OptionRow
                key={day ?? "any"}
                title={dayTitle(day)}
                meta={day && galleryRelativeDay(day, now) ? formatDate(parseFilterDay(day), now) : undefined}
                selected={day === uploadedDay}
                className={index === 0 ? "border-t-0" : undefined}
                onPress={() => {
                  onChangeUploadedDay(day);
                  setPanel("root");
                }}
              />
            ))}
          </View>
        </ScrollView>
      </BottomSheet>
    );
  }

  if (panel === "addedBy") {
    return (
      <BottomSheet
        testID="gallery-filters-added-by-sheet"
        visible={visible}
        onClose={onClose}
        onBack={discardAddedBy}
        backAccessibilityLabel={t("gallery.filter.addedByBack")}
        kind="task"
        title={t("gallery.filter.addedBy")}
        dismissAccessibilityLabel={t("gallery.filter.dismiss")}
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
      kind="task"
      title={t("gallery.filter.sheetTitle")}
      dismissAccessibilityLabel={t("gallery.filter.dismiss")}
    >
      <FilterSheetRow label={t("gallery.filter.addedBy")} value={addedBySummary} onPress={openAddedBy} />

      {uploadDays ? (
        <FilterSheetRow
          label={t("gallery.filter.uploaded")}
          value={dayTitle(uploadedDay)}
          onPress={() => setPanel("day")}
        />
      ) : null}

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
