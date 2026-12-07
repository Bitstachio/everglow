import { FilmGrain } from "@/components/ui/film-grain";
import { SafeAreaView } from "@/components/ui/safe-area-view";
import { ScreenState } from "@/components/ui/screen-state";
import { BackButton, TopBar } from "@/components/ui/top-bar";
import { useTranslation } from "react-i18next";
import { KeyboardAvoidingView, Platform } from "react-native";
import { EditEventDescriptionForm } from "../components/edit-event-description-form";
import { useEditEventDescriptionScreen } from "../hooks/use-edit-event-description-screen";

/** Edit the optional note for guests from settings. */
const EditEventDescriptionScreen = () => {
  const { t } = useTranslation(["event", "common"]);
  const { isLoading, loadFailure, loadFailedTitle, retryingLoad, onRetryLoad, form, onSubmit, onBack } =
    useEditEventDescriptionScreen();

  if (loadFailure) {
    return (
      <ScreenState
        state="error"
        title={loadFailedTitle}
        message={loadFailure.message}
        offline={loadFailure.offline}
        onRetry={onRetryLoad}
        retrying={retryingLoad}
        onBack={onBack}
      />
    );
  }

  if (isLoading) return <ScreenState state="loading" />;

  return (
    <SafeAreaView className="flex-1 bg-ground">
      <TopBar
        title={t("event:settings.editNote.title")}
        left={<BackButton accessibilityLabel={t("common:actions.back")} onPress={onBack} />}
      />
      <KeyboardAvoidingView className="flex-1" behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <EditEventDescriptionForm
          control={form.control}
          isDirty={form.formState.isDirty}
          isSubmitting={form.formState.isSubmitting}
          error={form.formState.errors.root?.server?.message}
          onSubmit={onSubmit}
          label={t("event:settings.editNote.label")}
          placeholder={t("event:settings.editNote.placeholder")}
          accessibilityLabel={t("event:settings.editNote.a11y")}
          hint={t("event:settings.editNote.hint")}
          saveLabel={t("common:actions.save")}
        />
      </KeyboardAvoidingView>
      <FilmGrain />
    </SafeAreaView>
  );
};

export default EditEventDescriptionScreen;
