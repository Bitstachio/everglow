import { useAuth } from "@/context/auth-context";
import { getErrorCode, getErrorMessage } from "@/lib/api/errors";
import { openLegalPage } from "@/lib/website";
import { router } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert } from "react-native";
import { normalizeUsername } from "../lib/username";
import { useOnboardingDraft } from "../onboarding-draft";
import { useUsernameAvailability } from "./use-username-availability";
import { useUsernameView } from "./use-username-view";

/** The API takes any non-empty name; two characters keeps a stray tap from signing every photo. */
export const ONBOARDING_NAME_MIN_LENGTH = 2;

/**
 * The first onboarding step: your name, a username, and the terms. The name
 * comes prefilled from the sign-in when there is one. The username is
 * lowercased as you type; the rule is checked on the phone first, then
 * availability after a short pause. The rule is shown only once the username
 * breaks it. A taken or reserved username offers free ones built from your
 * name. Continue sends name, username and accepted terms together, which
 * completes onboarding, then goes on to the photo. If onboarding was already
 * done, it goes on too.
 */
export const useOnboardingDetailsScreen = () => {
  const { t } = useTranslation(["onboarding", "common"]);
  const { completeOnboarding, refreshProfile, isLoading } = useAuth();
  const { name, setName, username, setUsername, acceptedTerms, setAcceptedTerms } = useOnboardingDraft();
  // A name can go between the check and the submit; the API then says USERNAME_TAKEN.
  const [takenOnSubmit, setTakenOnSubmit] = useState<string | null>(null);
  const trimmedName = name.trim();
  const availability = useUsernameAvailability(username, { name: trimmedName });
  const normalized = normalizeUsername(username);

  const view = useUsernameView(username, availability, takenOnSubmit);

  // Once shown, the terms stay: typing on must not take them away and bring them back with every check.
  const [termsReached, setTermsReached] = useState(acceptedTerms);
  if (view.kind === "available" && !termsReached) setTermsReached(true);

  const hasName = trimmedName.length >= ONBOARDING_NAME_MIN_LENGTH;
  const canContinue = hasName && view.kind === "available" && acceptedTerms && !isLoading;

  const onContinue = async () => {
    if (!canContinue) return;
    try {
      await completeOnboarding({ name: trimmedName, username: normalized, acceptedTerms: true });
      router.replace("/onboarding/photo");
    } catch (err) {
      const code = getErrorCode(err);
      if (code === "USERNAME_TAKEN" || code === "USERNAME_RESERVED") {
        setTakenOnSubmit(normalized);
        return;
      }
      // Onboarding already went through (an earlier Continue): load that profile and go on.
      if (code === "DETAILS_ALREADY_EXIST") {
        await refreshProfile().catch(() => null);
        router.replace("/onboarding/photo");
        return;
      }
      Alert.alert(t("username.failedTitle"), getErrorMessage(err, t("common:actions.tryAgain")));
    }
  };

  return {
    name,
    setName,
    username,
    normalized,
    view,
    showTerms: termsReached,
    acceptedTerms,
    isLoading,
    canContinue,
    setUsername: (typed: string) => setUsername(typed.toLowerCase()),
    pickSuggestion: (suggestion: string) => setUsername(suggestion),
    toggleTerms: () => setAcceptedTerms(!acceptedTerms),
    openTerms: () => void openLegalPage("terms"),
    openPrivacyPolicy: () => void openLegalPage("privacy"),
    onContinue,
  };
};
