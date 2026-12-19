import { useAuth } from "@/context/auth-context";
import { useOneAtATime } from "@/hooks/use-one-at-a-time";
import { getErrorCode, getErrorMessage } from "@/lib/api/errors";
import { openLegalPage } from "@/lib/website";
import { router } from "expo-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert } from "react-native";
import { normalizeUsername, usernameRuleBreak, type UsernameRuleBreak } from "../lib/username";
import { useOnboardingDraft } from "../onboarding-draft";
import { useUsernameAvailability } from "./use-username-availability";

/** The API takes any non-empty name; two characters keeps a stray tap from signing every photo. */
export const ONBOARDING_NAME_MIN_LENGTH = 2;

/** What the details step shows under the username. */
export type UsernameView =
  | { kind: "idle" }
  | { kind: "rule" }
  | { kind: "checking" }
  | { kind: "available" }
  | { kind: "taken"; suggestions: string[] }
  | { kind: "notAllowed"; message: string }
  | { kind: "notice"; message: string };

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

  const joinOr = (items: string[]) =>
    items.length === 1 ? items[0] : t("username.listOr", { head: items.slice(0, -1).join(", "), last: items.at(-1) });

  const notAllowedMessage = (ruleBreak: Exclude<UsernameRuleBreak, { kind: "tooShort" }>) => {
    if (ruleBreak.kind === "tooLong") return t("username.tooLong");
    const items = [
      ...(ruleBreak.spaces ? [t("username.spaces")] : []),
      ...ruleBreak.characters.map((character) => `“${character}”`),
    ];
    return t("username.notAllowed", { list: joinOr(items) });
  };

  const view = ((): UsernameView => {
    const ruleBreak = usernameRuleBreak(username);
    // Too short is still being typed, not a mistake: nothing shows until the name breaks the rule.
    if (ruleBreak && ruleBreak.kind !== "tooShort")
      return { kind: "notAllowed", message: notAllowedMessage(ruleBreak) };
    if (takenOnSubmit && takenOnSubmit === normalized) return { kind: "taken", suggestions: [] };

    switch (availability.status) {
      case "checking":
        return { kind: "checking" };
      case "available":
        return { kind: "available" };
      case "paused":
        return { kind: "notice", message: t("username.paused") };
      case "unavailable":
        if (availability.reason === "TAKEN" || availability.reason === "RESERVED") {
          return { kind: "taken", suggestions: availability.suggestions };
        }
        if (availability.reason === "INVALID_FORMAT") return { kind: "rule" };
        return { kind: "notice", message: t("username.checkFailed") };
      default:
        return { kind: "idle" };
    }
  })();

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
