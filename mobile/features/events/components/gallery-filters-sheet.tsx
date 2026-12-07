import { BottomSheet } from "@/components/ui/bottom-sheet/bottom-sheet";
import { Button } from "@/components/ui/button";
import { FilterSheetRow } from "@/components/ui/filter-sheet-row";
import { OptionRow } from "@/components/ui/option-row";
import { Spinner } from "@/components/ui/spinner";
import { formatDate } from "@/lib/format-date";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ScrollView, Text, View } from "react-native";
import {
  galleryRelativeDay,
  galleryUploadedDay,
  isEveryoneAddedBySelected,
  type GalleryFilters,
} from "../lib/gallery-filters";
import type { EventParticipantResponseDto, PhotoDayResponseDto } from "../types";
import { parseFilterDay } from "../utils";

/** The days Upload date offers, as the API counts them for the draft's people. */
export type GalleryUploadDays = {
  /** Newest first, each with its photo count. */
  days: PhotoDayResponseDto[];
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
};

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
  uploadDays: GalleryUploadDays;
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
 * lists Any time, then each day the gallery has photos on, the most recent
 * first, with how many; choosing one joins the draft and goes back to the
 * filters.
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
  const { t } = useTranslation(["event", "common"]);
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

  if (panel === "day") {
    const chooseDay = (day: string | null) => {
      onChangeUploadedDay(day);
      setPanel("root");
    };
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
        <ScrollView testID="gallery-filters-days" style={{ maxHeight: 420 }} bounces={uploadDays.days.length > 7}>
          <View accessibilityRole="radiogroup">
            <OptionRow
              title={t("gallery.filter.anyTime")}
              selected={uploadedDay === null}
              className="border-t-0"
              onPress={() => chooseDay(null)}
            />
            {uploadDays.days.map(({ date, count }) => {
              const title = dayTitle(date);
              // Today and Yesterday also carry their date.
              const shownDate = galleryRelativeDay(date, now) ? formatDate(parseFilterDay(date), now) : null;
              const countLabel = t("gallery.filter.dayCount", { count });
              return (
                <OptionRow
                  key={date}
                  title={title}
                  meta={shownDate ? `${shownDate} ${countLabel}` : countLabel}
                  accessibilityLabel={t("gallery.filter.dayA11y", {
                    day: shownDate ? `${title} ${shownDate}` : title,
                    count,
                  })}
                  selected={date === uploadedDay}
                  onPress={() => chooseDay(date)}
                />
              );
            })}
          </View>
          {uploadDays.loading ? (
            <View testID="gallery-filters-days-loading" className="items-start border-t border-sprocket py-3.5">
              <Spinner tone="muted" label={t("gallery.filter.daysLoading")} />
            </View>
          ) : null}
          {uploadDays.failed ? (
            <View className="items-start gap-3 border-t border-sprocket py-3.5">
              <Text className="font-sans text-body text-text-2">{t("gallery.filter.daysFailed")}</Text>
              <Button
                title={t("common:actions.retry")}
                accessibilityLabel={t("common:actions.retry")}
                variant="secondary"
                fullWidth={false}
                onPress={uploadDays.onRetry}
              />
            </View>
          ) : null}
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

      <FilterSheetRow
        label={t("gallery.filter.uploaded")}
        value={dayTitle(uploadedDay)}
        onPress={() => setPanel("day")}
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
