import { Button } from "@/components/ui/button";
import { Display, DISPLAY_TAGS } from "@/components/ui/display";
import { EdgePrint } from "@/components/ui/edge-print";
import { FilmGrain } from "@/components/ui/film-grain";
import { IndexRow } from "@/components/ui/index-row";
import { OptionRow } from "@/components/ui/option-row";
import { SafeAreaView } from "@/components/ui/safe-area-view";
import { BackButton, TopBar } from "@/components/ui/top-bar";
import { Trans, useTranslation } from "react-i18next";
import { ScrollView, Text, View } from "react-native";
import { useDeleteAccountScreen, type EventOutcome } from "../hooks/use-delete-account-screen";

const EVENT_OUTCOME_LABELS = {
  DELETED: "delete.eventDeleted",
  HANDED_OVER: "delete.eventStays",
  KEPT_FOR_REVIEW: "delete.eventKept",
} as const satisfies Record<EventOutcome, string>;

/** 14.11 Delete account: what happens to your frames, and to each roll you started. */
const DeleteAccountScreen = () => {
  const { t } = useTranslation(["you", "common"]);
  const { photos, rolls, showEvents, rollsFailed, isDeleting, onChoosePhotos, onRetryEvents, onDelete, onBack } =
    useDeleteAccountScreen();

  return (
    <SafeAreaView className="flex-1 bg-ground">
      <TopBar
        title={t("delete.edge")}
        left={<BackButton accessibilityLabel={t("common:actions.back")} onPress={onBack} />}
      />
      <ScrollView className="flex-1" contentContainerClassName="px-5 pb-6 pt-4">
        <Display>
          <Trans t={t} i18nKey="delete.title" components={DISPLAY_TAGS} />
        </Display>

        <View className="mt-9.5">
          <EdgePrint>{t("delete.photosEdge")}</EdgePrint>
          <View accessibilityRole="radiogroup">
            <OptionRow
              title={t("delete.keep")}
              description={t("delete.keepBody")}
              selected={photos === "KEEP"}
              onPress={() => onChoosePhotos("KEEP")}
              disabled={isDeleting}
            />
            <OptionRow
              title={t("delete.remove")}
              description={t("delete.removeBody")}
              selected={photos === "DELETE"}
              onPress={() => onChoosePhotos("DELETE")}
              disabled={isDeleting}
            />
          </View>
        </View>

        {showEvents ? (
          <View className="mt-9.5">
            <EdgePrint className="mb-1">{t("delete.eventsEdge")}</EdgePrint>
            <Text className="mb-3 font-sans text-body text-text-2">{t("delete.eventsBody")}</Text>
            {rollsFailed ? (
              <View className="items-start gap-2">
                <Text className="font-sans text-body text-text-2">{t("delete.eventsFailed")}</Text>
                <Button
                  title={t("delete.retry")}
                  variant="ghost"
                  fullWidth={false}
                  className="-ml-2"
                  onPress={onRetryEvents}
                />
              </View>
            ) : (
              rolls.map((roll, index) => (
                <IndexRow
                  key={roll.id}
                  first={index === 0}
                  truncate="label"
                  label={roll.title}
                  value={t(EVENT_OUTCOME_LABELS[roll.fate])}
                  lit
                />
              ))
            )}
          </View>
        ) : null}

        <Text className="mt-9.5 font-sans text-body text-text-2">{t("delete.kept")}</Text>
      </ScrollView>

      <View className="gap-2.5 px-5 pb-1 pt-3">
        <Button
          title={t("delete.confirm")}
          variant="danger"
          mark="✕"
          onPress={onDelete}
          disabled={!photos}
          isLoading={isDeleting}
        />
        <EdgePrint className="self-center">{photos ? t("delete.note") : t("delete.choose")}</EdgePrint>
      </View>
      <FilmGrain />
    </SafeAreaView>
  );
};

export default DeleteAccountScreen;
