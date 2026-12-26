import { useAuth } from "@/context/auth-context";
import { useOneAtATime } from "@/hooks/use-one-at-a-time";
import { getErrorCode, getErrorMessage } from "@/lib/api/errors";
import { offerSignInAgain } from "@/lib/sign-in-again";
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
 * comes prefilled from the sign-in when there is one. The username starts as
 * one made from the name and follows it until the person edits it or picks
 * another. It is lowercased as you type; the rule is checked on the phone
 * first, then availability after a short pause. The rule is shown only once
 * the username breaks it. A taken or reserved username offers free ones built
 * from your name. The terms show from the start, unticked. Continue sends
 * name, username and accepted terms together, which completes onboarding, then
 * goes on to the photo. If onboarding was already done, it goes on too.
 */
export const useOnboardingDetailsScreen = () => {
  const { t } = useTranslation(["onboarding", "common"]);
  const { completeOnboarding, refreshProfile, isLoading } = useAuth();
  const { name, setName, username, setUsername, acceptedTerms, setAcceptedTerms } = useOnboardingDraft();
  const trimmedName = name.trim();
  const availability = useUsernameAvailability(username, { name: trimmedName });
  const normalized = normalizeUsername(username);

  const { view, onLeaveField, onTaken } = useUsernameView(username, availability);

  // A name from the sign-in needs no keyboard over the username and the terms.
  const [asksForName] = useState(!trimmedName);

  const hasName = trimmedName.length >= ONBOARDING_NAME_MIN_LENGTH;
  const canContinue = hasName && view.kind === "available" && acceptedTerms && !isLoading;

  const { start, finish } = useOneAtATime();
  const onContinue = async () => {
    if (!canContinue || !start()) return;
    try {
      await completeOnboarding({ name: trimmedName, username: normalized, acceptedTerms: true });
      router.replace("/onboarding/photo");
    } catch (err) {
      finish();
      const code = getErrorCode(err);
      if (code === "USERNAME_TAKEN" || code === "USERNAME_RESERVED") {
        onTaken();
        return;
      }
      // Onboarding already went through (an earlier Continue): load that profile and go on.
      // Without it the photo step can't lead anywhere, so stay here, where Continue tries again.
      if (code === "DETAILS_ALREADY_EXIST") {
        let failure: unknown;
        const profile = await refreshProfile().catch((reason: unknown) => {
          failure = reason;
          return null;
        });
        if (profile) router.replace("/onboarding/photo");
        else if (!offerSignInAgain(failure)) Alert.alert(t("username.failedTitle"), t("common:actions.tryAgain"));
        return;
      }
      if (offerSignInAgain(err)) return;
      Alert.alert(t("username.failedTitle"), getErrorMessage(err, t("common:actions.tryAgain")));
    }
  };

  return {
    name,
    setName,
    asksForName,
    username,
    normalized,
    view,
    acceptedTerms,
    isLoading,
    canContinue,
    setUsername: (typed: string) => setUsername(typed.toLowerCase()),
    onLeaveUsername: onLeaveField,
    pickSuggestion: (suggestion: string) => setUsername(suggestion),
    toggleTerms: () => setAcceptedTerms(!acceptedTerms),
    openTerms: () => void openLegalPage("terms"),
    openPrivacyPolicy: () => void openLegalPage("privacy"),
    onContinue,
  };
};
