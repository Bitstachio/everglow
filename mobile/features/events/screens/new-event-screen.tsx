import { PhotoCropModal } from "@/components/photo-crop-modal";
import { BottomSheet } from "@/components/ui/bottom-sheet/bottom-sheet";
import { Button } from "@/components/ui/button";
import { EdgePrint, EdgeValue } from "@/components/ui/edge-print";
import { FilmGrain } from "@/components/ui/film-grain";
import { IconButton } from "@/components/ui/icon-button";
import { SafeAreaView } from "@/components/ui/safe-area-view";
import { DialogCard } from "@/components/ui/dialog-card";
import { Spinner } from "@/components/ui/spinner";
import { TopBar } from "@/components/ui/top-bar";
import { colorTokens } from "@/theme/tokens";
import { X } from "phosphor-react-native";
import { Controller } from "react-hook-form";
import { Trans, useTranslation } from "react-i18next";
import { KeyboardAvoidingView, Platform, ScrollView, Text, View } from "react-native";
import { COVER_ASPECT } from "../lib/cover-image";
import { DurationChoice } from "../components/duration-choice";
import { CoverPicker } from "../components/cover-picker";
import { GuestLine } from "../components/guest-line";
import { EventCard } from "../components/event-card";
import { EventNameField } from "../components/event-name-field";
import { EventLimitReached } from "../components/event-limit-reached";
import { WhenField } from "../components/when-field";
import { DatePickerCard } from "../components/date-picker-card";
import { useNewEventScreen } from "../hooks/use-new-event-screen";

/**
 * New event: name it, say when, choose the duration, add a cover. Asks before
 * throwing it away, and shows the open events when every slot the plan allows
 * is running. Opened from New event on Home.
 */
const NewEventScreen = () => {
  const { t } = useTranslation(["create", "common"]);
  const {
    status,
    onRetry,
    form,
    canLoad,
    isLoading,
    error,
    onLoad,
    whenField,
    guestLineRef,
    onNameSubmit,
    film,
    cover,
    coverCrop,
    when,
    full,
    onBackToEvents,
    onOpenEvent,
    leave,
    onClose,
  } = useNewEventScreen();

  return (
    <SafeAreaView className="flex-1 bg-ground">
      <TopBar
        title={t("title")}
        left={
          <IconButton accessibilityLabel={t("common:actions.close")} onPress={onClose}>
            <X size={18} weight="bold" color={colorTokens.text} />
          </IconButton>
        }
      />

      {status === "loading" ? (
        <View testID="new-event-loading" className="flex-1 items-center justify-center">
          <Spinner />
        </View>
      ) : status === "full" && full ? (
        <>
          <EventLimitReached
            edge={full.edge}
            title={full.title}
            body={
              <>
                {full.runs} {full.frees}
              </>
            }
          >
            {full.events.map((event) => (
              <EventCard key={event.id} event={event} showUntil onPress={() => onOpenEvent(event)} />
            ))}
          </EventLimitReached>
          <View className="px-5 pb-1 pt-3">
            <Button testID="new-event-full-back" title={t("full.back")} mark="‹" onPress={onBackToEvents} />
          </View>
        </>
      ) : status === "notReady" ? (
        <View className="flex-1 justify-between px-5 pb-1 pt-5">
          <View className="gap-3">
            <EdgePrint>{t("notReady.edge")}</EdgePrint>
            <Text className="font-sans text-body text-text-2">{t("notReady.body")}</Text>
          </View>
          <Button title={t("common:actions.retry")} mark="↻" onPress={onRetry} />
        </View>
      ) : (
        <KeyboardAvoidingView className="flex-1" behavior={Platform.OS === "ios" ? "padding" : "height"}>
          <ScrollView
            className="flex-1"
            contentContainerClassName="gap-4 px-5 pb-4 pt-4"
            keyboardShouldPersistTaps="handled"
          >
            <Controller
              control={form.control}
              name="title"
              render={({ field }) => (
                <EventNameField
                  testID="new-event-name"
                  label={t("label.name")}
                  placeholder={t("label.namePlaceholder")}
                  accessibilityLabel={t("label.nameA11y")}
                  value={field.value}
                  onChangeText={field.onChange}
                  onBlur={field.onBlur}
                  onSubmitEditing={onNameSubmit}
                  editable={!isLoading}
                />
              )}
            />

            <CoverPicker
              testID="new-event-cover"
              heading={t("cover.heading")}
              emptyLabel={t("cover.empty")}
              preparingLabel={t("cover.preparing")}
              disabled={isLoading}
              {...cover}
            />

            <Controller
              control={form.control}
              name="description"
              render={({ field }) => (
                <GuestLine
                  ref={guestLineRef}
                  label={t("guests.label")}
                  placeholder={t("guests.placeholder")}
                  accessibilityLabel={t("guests.a11y")}
                  value={field.value}
                  onChangeText={field.onChange}
                  onBlur={field.onBlur}
                  editable={!isLoading}
                />
              )}
            />

            <WhenField
              testID="new-event-when"
              heading={t("when.heading")}
              disabled={isLoading}
              onPress={when.onOpen}
              {...whenField}
            />

            <DurationChoice
              heading={t("duration.heading")}
              unit={t("duration.unit")}
              options={film.options}
              selected={film.selected}
              onSelect={film.onSelect}
              removed={
                film.closes ? (
                  <Trans
                    t={t}
                    i18nKey="duration.removed"
                    values={{ closes: film.closes }}
                    components={{ value: <EdgeValue>{null}</EdgeValue> }}
                  />
                ) : undefined
              }
            />
          </ScrollView>

          <View className="gap-2.5 px-5 pb-1 pt-3">
            {error ? (
              <Text accessibilityRole="alert" className="font-sans text-body text-pencil">
                {error}
              </Text>
            ) : null}
            <Button
              testID="new-event-load"
              title={t("load")}
              mark="▸"
              onPress={onLoad}
              isLoading={isLoading}
              disabled={!canLoad}
            />
          </View>
        </KeyboardAvoidingView>
      )}

      <FilmGrain />

      <PhotoCropModal {...coverCrop} shape={{ aspect: COVER_ASPECT }} />

      <BottomSheet visible={when.visible} onClose={when.onClose} kind="confirm" accessibilityLabel={t("when.edge")}>
        <DatePickerCard edge={t("when.edge")} {...when.slip} />
      </BottomSheet>

      <BottomSheet
        visible={leave.visible}
        onClose={leave.onKeepEditing}
        kind="confirm"
        accessibilityLabel={t("leave.title")}
      >
        <DialogCard edge={t("leave.edge")} title={t("leave.title")} body={t("leave.body")}>
          <Button title={t("leave.keep")} mark="‹" onPress={leave.onKeepEditing} />
          <Button title={t("leave.throwAway")} variant="secondary" mark="✕" onPress={leave.onThrowAway} />
        </DialogCard>
      </BottomSheet>
    </SafeAreaView>
  );
};

export default NewEventScreen;
