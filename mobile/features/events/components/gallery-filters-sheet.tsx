import { BottomSheet } from "@/components/ui/bottom-sheet/bottom-sheet";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { FilterSheetLabel } from "@/components/ui/filter-sheet-label";
import { FilterSheetRow } from "@/components/ui/filter-sheet-row";
import { OptionRow } from "@/components/ui/option-row";
import { formatDate } from "@/lib/format-date";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ScrollView, View } from "react-native";
import {
  galleryDayChoice,
  galleryUploadedDay,
  isEveryoneAddedBySelected,
  isGalleryUploadDay,
  type GalleryFilters,
  type GalleryUploadDays,
} from "../lib/gallery-filters";
import type { EventParticipantResponseDto } from "../types";
import { formatFilterDay, parseFilterDay } from "../utils";
import { GalleryDayPicker } from "./gallery-day-picker";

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
  /** The days photos can have been added on; null hides the day presets. */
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
 * Gallery Filter sheet: Added by (nested checklist) and Upload date presets.
 * Root Reset / Apply match home; Added by Done keeps pane edits, Back restores
 * the snapshot from when the pane opened. "Pick a day" opens the app's
 * calendar on the days photos could be added; Today and Yesterday show only
 * when they are among those days.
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

  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const choice = galleryDayChoice(draft, now);
  const pickedDay = choice === "day" ? galleryUploadedDay(draft) : null;
  const presets = [
    { key: "today", label: t("gallery.filter.today"), day: now },
    { key: "yesterday", label: t("gallery.filter.yesterday"), day: yesterday },
  ].filter((preset) => isGalleryUploadDay(preset.day, uploadDays));

  if (panel === "day" && uploadDays) {
    return (
      <BottomSheet
        testID="gallery-filters-day-sheet"
        visible={visible}
        onClose={onClose}
        onBack={() => setPanel("root")}
        backAccessibilityLabel={t("gallery.filter.dayBack")}
        title={t("gallery.filter.pickDay")}
        dismissAccessibilityLabel={t("gallery.filter.dismiss")}
        closeAccessibilityLabel={t("gallery.filter.close")}
      >
        <GalleryDayPicker
          days={uploadDays}
          selected={galleryUploadedDay(draft)}
          onSet={(day) => {
            onChangeUploadedDay(day);
            setPanel("root");
          }}
        />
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
      <FilterSheetRow label={t("gallery.filter.addedBy")} value={addedBySummary} onPress={openAddedBy} />

      <View className="gap-3">
        <FilterSheetLabel>{t("gallery.filter.uploaded")}</FilterSheetLabel>
        <View className="flex-row flex-wrap gap-2">
          <Chip
            variant="soft"
            label={t("gallery.filter.anyTime")}
            selected={choice === "any"}
            onPress={() => onChangeUploadedDay(null)}
          />
          {presets.map((preset) => (
            <Chip
              key={preset.key}
              variant="soft"
              label={preset.label}
              selected={choice === preset.key}
              onPress={() => onChangeUploadedDay(formatFilterDay(preset.day))}
            />
          ))}
          {uploadDays ? (
            <Chip
              variant="soft"
              label={pickedDay ? formatDate(parseFilterDay(pickedDay), now) : t("gallery.filter.pickDay")}
              accessibilityLabel={
                pickedDay
                  ? t("gallery.filter.pickedDayA11y", { day: formatDate(parseFilterDay(pickedDay), now) })
                  : undefined
              }
              selected={choice === "day"}
              onPress={() => setPanel("day")}
            />
          ) : null}
        </View>
      </View>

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
