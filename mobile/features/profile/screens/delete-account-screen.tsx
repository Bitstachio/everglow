import { BottomSheet } from "@/components/ui/bottom-sheet/bottom-sheet";
import { Button } from "@/components/ui/button";
import { DialogCard } from "@/components/ui/dialog-card";
import { Display } from "@/components/ui/display";
import { EdgePrint } from "@/components/ui/edge-print";
import { FilmGrain } from "@/components/ui/film-grain";
import { OptionRow } from "@/components/ui/option-row";
import { SafeAreaView } from "@/components/ui/safe-area-view";
import { ScreenState } from "@/components/ui/screen-state";
import { BackButton, TopBar } from "@/components/ui/top-bar";
import { useTranslation } from "react-i18next";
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
  const {
    photos,
    unsentCount,
    rolls,
    showEvents,
    eventsFailure,
    retryingEvents,
    isDeleting,
    choiceFixed,
    onChoosePhotos,
    onRetryEvents,
    onDelete,
    ask,
    onBack,
  } = useDeleteAccountScreen();

  return (
    <SafeAreaView className="flex-1 bg-ground">
      <TopBar
        title={t("delete.edge")}
        left={
          <BackButton
            testID="delete-account-back"
            accessibilityLabel={t("common:actions.back")}
            onPress={onBack}
            disabled={isDeleting}
          />
        }
      />
      <ScrollView className="flex-1" contentContainerClassName="px-5 pb-6 pt-4">
        <Display dim={t("delete.titleDim")}>{t("delete.title")}</Display>

        <View className="mt-9.5">
          <EdgePrint>{t("delete.photosEdge")}</EdgePrint>
          <View accessibilityRole="radiogroup">
            <OptionRow
              title={t("delete.keep")}
              description={t("delete.keepBody")}
              selected={photos === "KEEP"}
              onPress={() => onChoosePhotos("KEEP")}
              disabled={isDeleting || choiceFixed}
            />
            <OptionRow
              title={t("delete.remove")}
              description={t("delete.removeBody")}
              selected={photos === "DELETE"}
              onPress={() => onChoosePhotos("DELETE")}
              disabled={isDeleting || choiceFixed}
            />
          </View>
          {choiceFixed ? <Text className="mt-3 font-sans text-body text-text-2">{t("delete.choiceFixed")}</Text> : null}
          {unsentCount ? (
            <Text className="mt-3 font-sans text-body text-text-2">{t("unsent.delete", { count: unsentCount })}</Text>
          ) : null}
        </View>

        {showEvents ? (
          <View className="mt-9.5">
            <EdgePrint>{t("delete.eventsEdge")}</EdgePrint>
            {eventsFailure ? (
              <ScreenState
                inline
                state="error"
                message={eventsFailure.message}
                offline={eventsFailure.offline}
                onRetry={onRetryEvents}
                retrying={retryingEvents}
              />
            ) : (
              rolls.map((roll) => {
                const outcome = t(EVENT_OUTCOME_LABELS[roll.fate]);
                return (
                  <View
                    key={roll.id}
                    accessible
                    accessibilityLabel={`${roll.title}. ${outcome}`}
                    className="gap-0.5 border-t border-sprocket py-3.5"
                  >
                    {/* In full: it's how the person knows which event this is. */}
                    <Text className="font-sans-semibold text-name text-text">{roll.title}</Text>
                    <Text className="font-sans text-body text-text-2">{outcome}</Text>
                  </View>
                );
              })
            )}
          </View>
        ) : null}

        <Text className="mt-9.5 font-sans text-body text-text-2">{t("delete.kept")}</Text>
      </ScrollView>

      <View className="gap-2.5 px-5 pb-footer pt-3">
        <Button
          title={t("delete.confirm")}
          variant="danger"
          onPress={onDelete}
          disabled={!photos}
          isLoading={isDeleting}
        />
        <EdgePrint className="self-center text-center">{photos ? t("delete.note") : t("delete.choose")}</EdgePrint>
      </View>
      <FilmGrain />

      <BottomSheet
        testID="delete-account-dialog"
        visible={ask.visible}
        onClose={ask.onClose}
        kind="confirm"
        accessibilityLabel={t("delete.ask.title")}
        dismissible={!isDeleting}
        waitsToSettle
      >
        <DialogCard
          title={t("delete.ask.title")}
          body={ask.body}
          actions={
            <>
              <Button
                testID="delete-account-confirm"
                title={t("delete.confirm")}
                variant="danger"
                onPress={ask.onConfirm}
                isLoading={isDeleting}
              />
              <Button title={t("delete.ask.cancel")} variant="secondary" onPress={ask.onClose} disabled={isDeleting} />
            </>
          }
        />
      </BottomSheet>
    </SafeAreaView>
  );
};

export default DeleteAccountScreen;
