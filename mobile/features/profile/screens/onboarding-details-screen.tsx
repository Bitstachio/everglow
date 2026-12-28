import { Button } from "@/components/ui/button";
import { EdgePrint } from "@/components/ui/edge-print";
import { FilmGrain } from "@/components/ui/film-grain";
import { FormColumn } from "@/components/ui/form-column";
import { GreasePencil } from "@/components/ui/grease-pencil";
import { RuledInput } from "@/components/ui/ruled-input";
import { SafeAreaView } from "@/components/ui/safe-area-view";
import { useRef } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Text, TextInput, View } from "react-native";
import { OnboardingStepBar } from "../components/onboarding-step-bar";
import { TermsCheck } from "../components/terms-check";
import { UsernameCheckFailed } from "../components/username-check-failed";
import { UsernameSuggestions } from "../components/username-suggestions";
import { useOnboardingDetailsScreen } from "../hooks/use-onboarding-details-screen";

const STATUS = {
  checking: { key: "username.checking", tone: "edge" },
  available: { key: "username.available", tone: "text" },
  taken: { key: "username.taken", tone: "pencil" },
} as const;

/**
 * Your name, a username and the terms, on one step. A pencil tick when the
 * username is free; free ones to pick when it's taken; the rule only when the
 * username breaks it.
 */
const OnboardingDetailsScreen = () => {
  const { t } = useTranslation(["onboarding", "common"]);
  const usernameField = useRef<TextInput>(null);
  const {
    name,
    setName,
    asksForName,
    username,
    normalized,
    view,
    acceptedTerms,
    isLoading,
    canContinue,
    setUsername,
    onLeaveUsername,
    pickSuggestion,
    toggleTerms,
    openTerms,
    openPrivacyPolicy,
    onContinue,
  } = useOnboardingDetailsScreen();
  const status = view.kind in STATUS ? STATUS[view.kind as keyof typeof STATUS] : null;

  return (
    <SafeAreaView className="flex-1 bg-ground">
      <OnboardingStepBar label={t("step", { step: 1, total: 2 })} backLabel={t("common:actions.back")} />

      <FormColumn
        contentClassName="px-5 pb-4 pt-6"
        footer={
          <View className="px-5 pb-footer pt-3">
            <Button
              title={t("username.continue")}
              forward
              onPress={() => void onContinue()}
              disabled={!canContinue}
              isLoading={isLoading}
            />
          </View>
        }
      >
        <View className="mb-8 gap-2.5">
          <EdgePrint>{t("name.label")}</EdgePrint>
          <RuledInput
            testID="onboarding-name"
            size="name"
            placeholder={t("name.placeholder")}
            accessibilityLabel={t("name.placeholder")}
            value={name}
            onChangeText={setName}
            saving={isLoading}
            autoFocus={asksForName}
            autoCapitalize="words"
            // No iOS AutoFill: the name comes from the sign-in, and AutoFill's
            // bubble over an emptied field takes the keyboard's input.
            autoComplete="off"
            textContentType="none"
            returnKeyType="next"
            submitBehavior="submit"
            onSubmitEditing={() => usernameField.current?.focus()}
            maxLength={255}
          />
        </View>
        <View className="gap-2.5">
          <EdgePrint>{t("username.label")}</EdgePrint>
          <RuledInput
            ref={usernameField}
            testID="onboarding-username"
            size="handle"
            prefix="@"
            accessibilityLabel={t("username.fieldA11y")}
            value={username}
            onChangeText={setUsername}
            onBlur={onLeaveUsername}
            saving={isLoading}
            autoCapitalize="none"
            autoCorrect={false}
            // A new handle: no password-manager bar over the keyboard.
            autoComplete="off"
            textContentType="none"
            returnKeyType="done"
            onSubmitEditing={canContinue ? () => void onContinue() : undefined}
            maxLength={60}
            status={
              status ? (
                <EdgePrint tone={status.tone} className={status.tone === "text" ? "font-mono-semibold" : ""}>
                  {t(status.key)}
                </EdgePrint>
              ) : null
            }
          />
          {view.kind === "available" ? (
            <View className="absolute -top-1 right-7">
              <GreasePencil mark="tick" width={26} height={26} seed={2} drawOn />
            </View>
          ) : null}
        </View>

        {/* Room for two lines (in points), so the terms under it stay put. Only free names to pick need more. */}
        <View accessibilityLiveRegion="polite" className="mt-3 gap-1.5" style={{ minHeight: 34 }}>
          {view.kind === "rule" ? <EdgePrint>{t("username.ruleSentence")}</EdgePrint> : null}
          {view.kind === "hint" ? <EdgePrint>{view.message}</EdgePrint> : null}
          {view.kind === "available" ? <EdgePrint>{t("username.changeLimit")}</EdgePrint> : null}
          {view.kind === "taken" ? (
            <>
              <EdgePrint tone="text" className="font-mono-semibold">
                {t(view.suggestions.length > 0 ? "username.takenFree" : "username.takenTryAnother", {
                  username: normalized,
                })}
              </EdgePrint>
              {view.suggestions.length > 0 ? (
                <View className="mt-2">
                  <UsernameSuggestions
                    suggestions={view.suggestions}
                    onPick={pickSuggestion}
                    pickLabel={(suggestion) => t("username.useSuggestion", { username: suggestion })}
                  />
                </View>
              ) : null}
            </>
          ) : null}
          {view.kind === "notAllowed" ? (
            <>
              <EdgePrint tone="pencil">{view.message}</EdgePrint>
              <EdgePrint>{t("username.ruleSentence")}</EdgePrint>
            </>
          ) : null}
          {view.kind === "checkFailed" ? <UsernameCheckFailed onRetry={view.onRetry} /> : null}
          {view.kind === "notice" ? <EdgePrint tone="pencil">{view.message}</EdgePrint> : null}
        </View>

        <View className="mt-8.5">
          <TermsCheck
            testID="onboarding-terms"
            checked={acceptedTerms}
            onToggle={toggleTerms}
            accessibilityLabel={t("username.termsA11y")}
            disabled={isLoading}
          >
            <Trans
              t={t}
              i18nKey="username.terms"
              components={{
                terms: (
                  <Text
                    accessibilityRole="link"
                    onPress={openTerms}
                    className="font-sans-semibold text-text underline"
                  />
                ),
                privacy: (
                  <Text
                    accessibilityRole="link"
                    onPress={openPrivacyPolicy}
                    className="font-sans-semibold text-text underline"
                  />
                ),
              }}
            />
          </TermsCheck>
        </View>
      </FormColumn>
      <FilmGrain />
    </SafeAreaView>
  );
};

export default OnboardingDetailsScreen;
