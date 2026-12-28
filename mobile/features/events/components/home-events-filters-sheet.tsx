import { BottomSheet } from "@/components/ui/bottom-sheet/bottom-sheet";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { FilterSheetLabel } from "@/components/ui/filter-sheet-label";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import type { AccessLevel } from "../types";
import { ROLE_KEY } from "../lib/role-labels";
import {
  HOME_EVENTS_ROLE_OPTIONS,
  HOME_EVENTS_STATUS_OPTIONS,
  type HomeEventsFilters,
  type HomeEventsGalleryStatus,
} from "../lib/home-events-filters";
import type { EventsListSortDirection } from "../utils";

type HomeEventsFiltersSheetProps = {
  visible: boolean;
  draft: HomeEventsFilters;
  onClose: () => void;
  onToggleStatus: (status: HomeEventsGalleryStatus) => void;
  onToggleRole: (role: AccessLevel) => void;
  onChangeSort: (direction: EventsListSortDirection) => void;
  onReset: () => void;
  onApply: () => void;
};

const STATUS_LABEL_KEY: Record<HomeEventsGalleryStatus, "open" | "upcoming" | "closed"> = {
  OPEN: "open",
  UPCOMING: "upcoming",
  CLOSED: "closed",
};

export const HomeEventsFiltersSheet = ({
  visible,
  draft,
  onClose,
  onToggleStatus,
  onToggleRole,
  onChangeSort,
  onReset,
  onApply,
}: HomeEventsFiltersSheetProps) => {
  const { t } = useTranslation(["home", "common"]);

  return (
    <BottomSheet
      testID="home-events-filters-sheet"
      visible={visible}
      onClose={onClose}
      kind="task"
      title={t("filters.sheetTitle")}
      dismissAccessibilityLabel={t("filters.dismiss")}
      footer={
        <View className="flex-row gap-3">
          <Button
            title={t("filters.reset")}
            accessibilityLabel={t("filters.reset")}
            variant="secondary"
            onPress={onReset}
            fullWidth={false}
            className="flex-1"
          />
          <Button
            title={t("filters.apply")}
            accessibilityLabel={t("filters.apply")}
            onPress={onApply}
            fullWidth={false}
            className="flex-1"
          />
        </View>
      }
    >
      <View className="gap-3">
        <FilterSheetLabel>{t("filters.status")}</FilterSheetLabel>
        {/* Each chip is at least as wide as its word, and they share what is left of the row. */}
        <View className="flex-row flex-wrap gap-2">
          {HOME_EVENTS_STATUS_OPTIONS.map((status) => {
            const label = t(`event.status.${STATUS_LABEL_KEY[status]}`);
            return (
              <Chip
                key={status}
                label={label}
                selected={draft.statuses.includes(status)}
                accessibilityLabel={t("filters.statusA11y", { status: label })}
                onPress={() => onToggleStatus(status)}
                className="grow"
              />
            );
          })}
        </View>
      </View>

      <View className="gap-3">
        <FilterSheetLabel>{t("filters.role")}</FilterSheetLabel>
        <View className="flex-row flex-wrap gap-2">
          {HOME_EVENTS_ROLE_OPTIONS.map((role) => {
            const label = t(ROLE_KEY[role]);
            return (
              <Chip
                key={role}
                label={label}
                selected={draft.roles.includes(role)}
                accessibilityLabel={t("filters.roleA11y", { role: label })}
                onPress={() => onToggleRole(role)}
                className="grow"
              />
            );
          })}
        </View>
      </View>

      <View className="gap-3 pb-2">
        <FilterSheetLabel>{t("filters.sort")}</FilterSheetLabel>
        {/* Two halves of the row; with large text each keeps its whole word and takes a line. */}
        <View className="flex-row flex-wrap gap-2">
          <Chip
            label={t("filters.sortEarliest")}
            selected={draft.sortDirection === "asc"}
            accessibilityLabel={t("filters.sortEarliest")}
            onPress={() => onChangeSort("asc")}
            className="min-w-[48%] grow"
          />
          <Chip
            label={t("filters.sortLatest")}
            selected={draft.sortDirection === "desc"}
            accessibilityLabel={t("filters.sortLatest")}
            onPress={() => onChangeSort("desc")}
            className="min-w-[48%] grow"
          />
        </View>
      </View>
    </BottomSheet>
  );
};
