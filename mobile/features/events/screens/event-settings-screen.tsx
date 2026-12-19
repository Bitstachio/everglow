import { PhotoCropModal } from "@/components/photo-crop-modal";
import { BottomSheet } from "@/components/ui/bottom-sheet/bottom-sheet";
import { Button } from "@/components/ui/button";
import { Display } from "@/components/ui/display";
import { EdgePrint, EdgeValue } from "@/components/ui/edge-print";
import { FilmGrain } from "@/components/ui/film-grain";
import { IndexRow } from "@/components/ui/index-row";
import { SafeAreaView } from "@/components/ui/safe-area-view";
import { ScreenState } from "@/components/ui/screen-state";
import { BackButton, TopBar } from "@/components/ui/top-bar";
import { Trans, useTranslation } from "react-i18next";
import { ScrollView, Text, View } from "react-native";
import { COVER_ASPECT } from "../lib/cover-image";
import { DeleteEventDialog } from "../components/delete-event-dialog";
import { DurationChoice } from "../components/duration-choice";
import { DatePickerCard } from "../components/date-picker-card";
import { EventTextSheet } from "../components/event-text-sheet";
import { TimeZoneSheet } from "../components/time-zone-sheet";
import { useEventSettingsScreen } from "../hooks/use-event-settings-screen";

/** Roll settings for an upcoming or open roll. */
const EventSettingsScreen = () => {
  const { t } = useTranslation(["event", "common"]);
  const screen = useEventSettingsScreen();

  if (screen.loadFailure) {
    return (
      <ScreenState
        state="error"
        title={t("event:settings.loadFailed")}
        message={screen.loadFailure.message}
        offline={screen.loadFailure.offline}
        onRetry={screen.onRetryLoad}
        retrying={screen.retryingLoad}
        onBack={screen.onBack}
      />
    );
  }

  if (screen.isLoading || !screen.event) return <ScreenState state="loading" label={t("event:settings.loading")} />;

  const { when, film, deleteEvent } = screen;

  return (
    <SafeAreaView className="flex-1 bg-ground">
      <TopBar
        title={t("event:settings.title")}
        left={<BackButton accessibilityLabel={t("common:actions.back")} onPress={screen.onBack} />}
      />

      <ScrollView className="flex-1" contentContainerClassName="px-5 pb-8 pt-4">
        <Display>{screen.title}</Display>
        <EdgePrint className="mt-2">{screen.subtitle}</EdgePrint>

        <View className="mt-10">
          <IndexRow
            first
            label={t("event:settings.name")}
            value={screen.nameValue}
            preserveCase
            onPress={screen.onOpenName}
          />
          <IndexRow
            label={t("event:settings.cover")}
            value={screen.coverValue}
            disabled={screen.isUpdatingCover}
            onPress={screen.onOpenCover}
          />
          <IndexRow
            label={t("event:settings.note")}
            value={screen.noteValue}
            preserveCase
            onPress={screen.onOpenNote}
          />
          <IndexRow
            label={t("event:settings.when")}
            value={screen.whenValue}
            lit={!screen.scheduleLocked}
            onPress={screen.onOpenWhen}
          />
          <IndexRow
            label={t("event:settings.timeZone")}
            value={screen.timeZoneValue}
            lit={!screen.scheduleLocked}
            onPress={screen.onOpenTimeZone}
          />
          <IndexRow
            label={t("event:settings.duration")}
            value={screen.filmValue}
            lit={!screen.scheduleLocked}
            onPress={screen.onOpenFilm}
          />
          <IndexRow label={t("event:settings.storage")} value={screen.storageValue} />
          <IndexRow label={t("event:settings.invites")} value={screen.invitesValue} />
        </View>

        <View className="mt-10">
          {screen.onEnd ? <IndexRow first label={t("event:settings.end")} onPress={screen.onEnd} /> : null}
          <IndexRow
            first={!screen.onEnd}
            muted
            label={t("event:settings.delete")}
            value={screen.deleteRow.value}
            disabled={screen.deleteRow.disabled}
            onPress={screen.deleteRow.onPress}
          />
        </View>

        {screen.scheduleLocked && screen.event.galleryState === "OPEN" ? (
          <Text className="mt-16 font-sans text-body text-text-2">{t("event:settings.scheduleLockedNote")}</Text>
        ) : null}
      </ScrollView>

      <FilmGrain />

      <PhotoCropModal {...screen.coverCrop} shape={{ aspect: COVER_ASPECT }} />

      <EventTextSheet {...screen.name} />
      <EventTextSheet {...screen.note} />

      <BottomSheet visible={when.visible} onClose={when.onClose} kind="confirm" accessibilityLabel={when.edge}>
        <DatePickerCard
          edge={when.edge}
          months={when.months}
          monthIndex={when.monthIndex}
          onMonthChange={when.onMonthChange}
          previous={when.previous}
          next={when.next}
          weekdays={when.weekdays}
          note={
            <View>
              {when.people ? <Text className="font-sans text-body text-text-2">{when.people}</Text> : null}
              {when.error ? (
                <Text accessibilityRole="alert" className="mt-1.5 font-sans text-body text-pencil">
                  {when.error}
                </Text>
              ) : null}
            </View>
          }
          setLabel={when.setLabel}
          onSet={when.onSet}
          isSetting={when.isSetting}
        />
      </BottomSheet>

      <TimeZoneSheet {...screen.timeZoneSheet} />

      <BottomSheet
        visible={film.visible}
        onClose={film.onClose}
        kind="confirm"
        accessibilityLabel={film.heading}
        dismissible={!film.isSaving}
      >
        <DurationChoice
          heading={film.heading}
          unit={film.unit}
          options={film.options}
          selected={film.selected}
          onSelect={film.onSelect}
          removed={
            film.closes ? (
              <Trans
                t={t}
                i18nKey="event:settings.editDuration.removed"
                values={{ closes: film.closes }}
                components={{ value: <EdgeValue>{null}</EdgeValue> }}
              />
            ) : undefined
          }
        />
        {film.error ? (
          <Text accessibilityRole="alert" className="mt-3 font-sans text-body text-pencil">
            {film.error}
          </Text>
        ) : null}
        <View className="mt-4">
          <Button
            title={film.saveLabel}
            onPress={film.onSave}
            isLoading={film.isSaving}
            disabled={film.isSaving || !film.canSave}
          />
        </View>
      </BottomSheet>

      <BottomSheet
        testID="delete-event-dialog"
        visible={deleteEvent.visible}
        onClose={deleteEvent.onClose}
        onClosed={deleteEvent.onClosed}
        kind="confirm"
        accessibilityLabel={t("settings.deleteEvent.title")}
        dismissible={!deleteEvent.isDeleting}
      >
        <DeleteEventDialog
          edge={deleteEvent.edge}
          body={deleteEvent.body}
          confirmLabel={deleteEvent.confirmLabel}
          error={deleteEvent.error}
          isDeleting={deleteEvent.isDeleting}
          onConfirm={deleteEvent.onConfirm}
          onKeep={deleteEvent.onClose}
        />
      </BottomSheet>
    </SafeAreaView>
  );
};

export default EventSettingsScreen;
