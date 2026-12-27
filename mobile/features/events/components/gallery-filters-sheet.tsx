import { AppIcon } from "@/components/ui/app-icon";
import { BottomSheet } from "@/components/ui/bottom-sheet/bottom-sheet";
import { Button } from "@/components/ui/button";
import { FilterSheetLabel } from "@/components/ui/filter-sheet-label";
import { IndexRow } from "@/components/ui/index-row";
import { OptionRow } from "@/components/ui/option-row";
import { EdgePrint } from "@/components/ui/edge-print";
import { cn } from "@/lib/cn";
import { colorTokens } from "@/theme/tokens";
import { CalendarBlank } from "phosphor-react-native";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { formatDate } from "@/lib/format-date";
import { calendarDayIn } from "@/lib/time-zone";
import { Pressable, Text, View } from "react-native";
import {
  galleryUploadedWindow,
  isEveryoneAddedBySelected,
  type GalleryFilters,
  type UploadedDayField,
} from "../lib/gallery-filters";
import type { EventParticipantResponseDto } from "../types";
import { displayFilterDay, formatFilterDay, parseFilterDay } from "../utils";
import { DatePickerCard } from "./date-picker-card/date-picker-card";

type GalleryFiltersSheetProps = {
  visible: boolean;
  draft: GalleryFilters;
  participants: EventParticipantResponseDto[];
  currentUserId?: string;
  /** When the gallery opened: nothing was uploaded before that day. */
  galleryOpensAt: string;
  /** The event's time zone: the days that can be picked are its days. */
  timezone: string;
  onClose: () => void;
  onToggleAddedBy: (userId: string) => void;
  /** Replace the Added by draft (discard back to a snapshot, or clear). */
  onSetAddedBy: (userIds: string[]) => void;
  /** Clears only the Added by draft (this pane’s Reset). */
  onResetAddedBy: () => void;
  onChangeUploadedFrom: (value: string | null) => void;
  onChangeUploadedTo: (value: string | null) => void;
  onReset: () => void;
  onApply: () => void;
};

type Panel = "root" | "addedBy" | UploadedDayField;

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
 * Gallery Filter sheet: Added by (nested checklist) and Uploaded day range (a
 * nested calendar for each end). Root Reset / Apply match home; Added by Done
 * keeps pane edits, Back restores the snapshot from when the pane opened. In
 * the calendar, Set keeps the tapped day and Back the day from before.
 */
export const GalleryFiltersSheet = ({
  visible,
  draft,
  participants,
  currentUserId,
  galleryOpensAt,
  timezone,
  onClose,
  onToggleAddedBy,
  onSetAddedBy,
  onResetAddedBy,
  onChangeUploadedFrom,
  onChangeUploadedTo,
  onReset,
  onApply,
}: GalleryFiltersSheetProps) => {
  const { t } = useTranslation("event");
  const [panel, setPanel] = useState<Panel>("root");
  /** Added by ids when the pane opened — back restores this. */
  const [addedByBaseline, setAddedByBaseline] = useState<string[]>([]);

  // The event's days, which can be a day off the phone's.
  const today = calendarDayIn(new Date(), timezone);
  /** The day tapped in the calendar, until Set puts it in the draft. */
  const [pickedDay, setPickedDay] = useState(today);
  const openDay = (field: UploadedDayField) => {
    const chosen = draft[field];
    setPickedDay(chosen ? parseFilterDay(chosen) : today);
    setPanel(field);
  };

  // Reset the nested pane when the sheet closes.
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

  if (panel === "addedBy") {
    return (
      <BottomSheet
        testID="gallery-filters-added-by-sheet"
        visible={visible}
        onClose={onClose}
        onBack={discardAddedBy}
        backAccessibilityLabel={t("gallery.filter.backToFilters")}
        kind="task"
        title={t("gallery.filter.addedBy")}
        dismissAccessibilityLabel={t("gallery.filter.dismiss")}
        footer={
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
        }
      >
        <View testID="gallery-filters-uploaders" className="pb-2">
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
        </View>
      </BottomSheet>
    );
  }

  if (panel !== "root") {
    const isFrom = panel === "uploadedFrom";
    const onChangeDay = isFrom ? onChangeUploadedFrom : onChangeUploadedTo;
    return (
      <BottomSheet
        testID="gallery-filters-day-sheet"
        visible={visible}
        onClose={onClose}
        onBack={() => setPanel("root")}
        backAccessibilityLabel={t("gallery.filter.backToFilters")}
        kind="task"
        title={isFrom ? t("gallery.filter.uploadedFromTitle") : t("gallery.filter.uploadedToTitle")}
        dismissAccessibilityLabel={t("gallery.filter.dismiss")}
        footer={
          <Button
            testID="date-picker-set"
            title={t("gallery.filter.setDay", { day: formatDate(pickedDay) })}
            onPress={() => {
              onChangeDay(formatFilterDay(pickedDay));
              setPanel("root");
            }}
          />
        }
      >
        <DatePickerCard
          day={pickedDay}
          earliest={calendarDayIn(new Date(galleryOpensAt), timezone)}
          latest={today}
          window={galleryUploadedWindow(draft, panel, pickedDay)}
          onPick={setPickedDay}
        />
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
      footer={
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
      }
    >
      <IndexRow first label={t("gallery.filter.addedBy")} value={addedBySummary} onPress={openAddedBy} />

      <View className="gap-3 pb-2">
        <FilterSheetLabel>{t("gallery.filter.uploaded")}</FilterSheetLabel>
        <View className="flex-row gap-3">
          <View className="flex-1 gap-2">
            <EdgePrint>{t("gallery.filter.uploadedFrom")}</EdgePrint>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("gallery.filter.uploadedFromA11y")}
              onPress={() => openDay("uploadedFrom")}
              className="min-h-12 flex-row items-center gap-2 rounded-paper border border-line bg-ground px-3.5 py-2 active:opacity-60"
            >
              <AppIcon icon={CalendarBlank} size="xs" color={colorTokens.text2} />
              <Text className={cn("shrink font-sans text-body", draft.uploadedFrom ? "text-text" : "text-text-2")}>
                {draft.uploadedFrom ? displayFilterDay(draft.uploadedFrom) : t("gallery.filter.selectDay")}
              </Text>
            </Pressable>
          </View>
          <View className="flex-1 gap-2">
            <EdgePrint>{t("gallery.filter.uploadedTo")}</EdgePrint>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("gallery.filter.uploadedToA11y")}
              onPress={() => openDay("uploadedTo")}
              className="min-h-12 flex-row items-center gap-2 rounded-paper border border-line bg-ground px-3.5 py-2 active:opacity-60"
            >
              <AppIcon icon={CalendarBlank} size="xs" color={colorTokens.text2} />
              <Text className={cn("shrink font-sans text-body", draft.uploadedTo ? "text-text" : "text-text-2")}>
                {draft.uploadedTo ? displayFilterDay(draft.uploadedTo) : t("gallery.filter.selectDay")}
              </Text>
            </Pressable>
          </View>
        </View>
      </View>
    </BottomSheet>
  );
};
