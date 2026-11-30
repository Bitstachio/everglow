import { Display } from "@/components/ui/display";
import { FilmGrain } from "@/components/ui/film-grain";
import { LabCard } from "@/components/ui/lab-card";
import { SafeAreaView } from "@/components/ui/safe-area-view";
import { BackButton, TopBar } from "@/components/ui/top-bar";
import { Controller, useWatch } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { KeyboardAvoidingView, Platform, Text, View } from "react-native";
import { EditLabCard } from "../components/edit-lab-card";
import { EditUsernameForm } from "../components/edit-username-form";
import { useEditUsernameScreen } from "../hooks/use-edit-username-screen";

/** Username on the card; locked state keeps the card and explains when it opens again. */
const EditUsernameScreen = () => {
  const { t } = useTranslation(["you", "onboarding", "common"]);
  const { form, onSubmit, availability, displayName, card, opensOn, onBack } = useEditUsernameScreen();
  const username = useWatch({ control: form.control, name: "username" }) ?? "";

  return (
    <SafeAreaView className="flex-1 bg-ground">
      <TopBar
        title={t("username.title")}
        left={<BackButton accessibilityLabel={t("common:actions.back")} onPress={onBack} />}
      />
      {opensOn ? (
        <View className="px-5.5 pt-4">
          <LabCard {...card} />
          <View className="mt-8 px-2">
            <Display variant="slip" dim={t("username.laterTitleDim", { date: opensOn })}>
              {t("username.laterTitle")}
            </Display>
            <Text className="mt-3 font-sans text-body text-text-2">{t("username.laterBody")}</Text>
          </View>
        </View>
      ) : (
        <KeyboardAvoidingView className="flex-1" behavior={Platform.OS === "ios" ? "padding" : undefined}>
          <View className="flex-1 px-5.5 pt-4">
            <Controller
              control={form.control}
              name="username"
              render={({ field }) => (
                <EditLabCard
                  mode="username"
                  title={card.title}
                  photoUri={card.photoUri}
                  photoCacheKey={card.photoCacheKey}
                  nameLabel={t("onboarding:card.name")}
                  name={displayName}
                  usernameLabel={t("onboarding:card.username")}
                  usernameA11y={t("username.fieldA11y")}
                  value={field.value}
                  onChangeText={(typed) => field.onChange(typed.toLowerCase())}
                  onBlur={field.onBlur}
                  onSubmitEditing={onSubmit}
                  editable={!form.formState.isSubmitting}
                />
              )}
            />

            <View className="mt-8 flex-1">
              <EditUsernameForm
                username={username}
                isDirty={form.formState.isDirty}
                isSubmitting={form.formState.isSubmitting}
                availability={availability}
                fieldError={form.formState.errors.username?.message}
                error={form.formState.errors.root?.server?.message}
                onSubmit={onSubmit}
              />
            </View>
          </View>
        </KeyboardAvoidingView>
      )}
      <FilmGrain />
    </SafeAreaView>
  );
};

export default EditUsernameScreen;
