import { AppIcon } from "@/components/ui/app-icon";
import { BottomSheet } from "@/components/ui/bottom-sheet/bottom-sheet";
import { Button } from "@/components/ui/button";
import { FilterSheetLabel } from "@/components/ui/filter-sheet-label";
import { FilterSheetRow } from "@/components/ui/filter-sheet-row";
import { OptionRow } from "@/components/ui/option-row";
import { ThemedText } from "@/components/ui/themed-text";
import DateTimePicker from "@react-native-community/datetimepicker";
import { Calendar } from "lucide-react-native";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Platform, Pressable, ScrollView, View } from "react-native";
import {
  isEveryoneAddedBySelected,
  selectedAddedByIds,
  type GalleryFilters,
} from "../lib/gallery-filters";
import type { EventParticipantResponseDto } from "../types";
import { displayFilterDay, formatFilterDay, parseFilterDay } from "../utils";

type GalleryFiltersSheetProps = {
  visible: boolean;
  draft: GalleryFilters;
  participants: EventParticipantResponseDto[];
  currentUserId?: string;
  onClose: () => void;
  onToggleAddedBy: (userId: string) => void;
  onSelectEveryoneAddedBy: () => void;
  /** Replace the Added by draft (discard back to a snapshot, or clear). */
  onSetAddedBy: (userIds: string[]) => void;
  /** Clears only the Added by draft (this pane’s Reset). */
  onResetAddedBy: () => void;
  onChangeUploadedFrom: (value: string | null) => void;
  onChangeUploadedTo: (value: string | null) => void;
  onReset: () => void;
  onApply: () => void;
};

type Panel = "root" | "addedBy";
type DateField = "uploadedFrom" | "uploadedTo";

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
 * Gallery Filter sheet: Added by (nested checklist with Everyone) and Uploaded
 * day range. Root Reset / Apply match home; Added by Done keeps pane edits,
 * Back restores the snapshot from when the pane opened.
 */
export const GalleryFiltersSheet = ({
  visible,
  draft,
  participants,
  currentUserId,
  onClose,
  onToggleAddedBy,
  onSelectEveryoneAddedBy,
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
  const [activeDateField, setActiveDateField] = useState<DateField | null>(null);

  useEffect(() => {
    if (!visible) {
      setPanel("root");
      setActiveDateField(null);
    }
  }, [visible]);

  const uploaders = participants
    .filter((participant) => participant.photoCount > 0)
    .sort((a, b) => {
      if (a.userId === currentUserId) return -1;
      if (b.userId === currentUserId) return 1;
      return (a.name || "").localeCompare(b.name || "");
    });
  const uploaderIds = uploaders.map((participant) => participant.userId);
  const checkedIds = selectedAddedByIds(draft.addedByIds, uploaderIds);
  const everyoneSelected = isEveryoneAddedBySelected(draft.addedByIds, uploaderIds);

  const labelFor = (participant: EventParticipantResponseDto) =>
    uploaderLabel(participant, currentUserId, (name) => t("people.you", { name }), t("people.unknown"));

  const addedBySummary = (() => {
    if (everyoneSelected) return t("gallery.filter.addedByEveryone");
    if (draft.addedByIds.length === 1) {
      const person = uploaders.find((participant) => participant.userId === draft.addedByIds[0]);
      return person ? labelFor(person) : t("gallery.filter.addedByCount", { count: 1 });
    }
    return t("gallery.filter.addedByCount", { count: draft.addedByIds.length });
  })();

  const openAddedBy = () => {
    setActiveDateField(null);
    setAddedByBaseline([...draft.addedByIds]);
    setPanel("addedBy");
  };

  const discardAddedBy = () => {
    onSetAddedBy(addedByBaseline);
    setPanel("root");
  };

  const toggleDateField = (field: DateField) => {
    setActiveDateField((current) => (current === field ? null : field));
  };

  const handleDateChange = (event: { type: string }, selectedDate?: Date) => {
    if (!activeDateField) return;
    if (Platform.OS === "android") setActiveDateField(null);
    if (event.type !== "set" || !selectedDate) return;
    const next = formatFilterDay(selectedDate);
    if (activeDateField === "uploadedFrom") onChangeUploadedFrom(next);
    else onChangeUploadedTo(next);
  };

  const datePickerValue = activeDateField
    ? parseFilterDay(activeDateField === "uploadedFrom" ? draft.uploadedFrom : draft.uploadedTo)
    : new Date();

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
          <OptionRow
            multiple
            title={t("gallery.filter.addedByEveryone")}
            selected={everyoneSelected}
            accessibilityLabel={t("gallery.filter.addedByEveryoneA11y")}
            className="border-t-0"
            onPress={onSelectEveryoneAddedBy}
          />
          {uploaders.map((participant) => {
            const label = labelFor(participant);
            return (
              <OptionRow
                key={participant.userId}
                multiple
                title={label}
                meta={t("gallery.filter.personCount", { count: participant.photoCount })}
                selected={checkedIds.includes(participant.userId)}
                accessibilityLabel={t("gallery.filter.personA11y", {
                  name: label,
                  count: participant.photoCount,
                })}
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
      {activeDateField ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("gallery.filter.closeDatePicker")}
          className="absolute inset-0 z-10"
          onPress={() => setActiveDateField(null)}
        />
      ) : null}

      <FilterSheetRow label={t("gallery.filter.addedBy")} value={addedBySummary} onPress={openAddedBy} />

      <View className="gap-3">
        <FilterSheetLabel>{t("gallery.filter.uploaded")}</FilterSheetLabel>
        <View className="flex-row gap-3">
          <View className="flex-1 gap-2">
            <ThemedText className="text-sm font-medium">{t("gallery.filter.uploadedFrom")}</ThemedText>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("gallery.filter.uploadedFromA11y")}
              onPress={() => toggleDateField("uploadedFrom")}
              className="h-12 flex-row items-center gap-2 rounded-2xl border border-border bg-background px-4"
            >
              <AppIcon icon={Calendar} size="xs" className="text-muted" />
              <ThemedText className="text-base" tone={draft.uploadedFrom ? "foreground" : "subtle"}>
                {draft.uploadedFrom
                  ? displayFilterDay(draft.uploadedFrom)
                  : t("gallery.filter.selectDay")}
              </ThemedText>
            </Pressable>
          </View>
          <View className="flex-1 gap-2">
            <ThemedText className="text-sm font-medium">{t("gallery.filter.uploadedTo")}</ThemedText>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("gallery.filter.uploadedToA11y")}
              onPress={() => toggleDateField("uploadedTo")}
              className="h-12 flex-row items-center gap-2 rounded-2xl border border-border bg-background px-4"
            >
              <AppIcon icon={Calendar} size="xs" className="text-muted" />
              <ThemedText className="text-base" tone={draft.uploadedTo ? "foreground" : "subtle"}>
                {draft.uploadedTo ? displayFilterDay(draft.uploadedTo) : t("gallery.filter.selectDay")}
              </ThemedText>
            </Pressable>
          </View>
        </View>

        {activeDateField ? (
          <View className="z-20" pointerEvents="box-none">
            <DateTimePicker
              value={datePickerValue}
              mode="date"
              display={Platform.OS === "ios" ? "spinner" : "default"}
              onChange={handleDateChange}
            />
          </View>
        ) : null}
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
