import { useTranslation } from "react-i18next";
import {
  normalizeUsername,
  usernameRuleBreak,
  type UsernameAvailabilityState,
  type UsernameRuleBreak,
  type UsernameView,
} from "../lib/username";

/**
 * Turns the checks on a typed username into the one thing to say about it, the
 * same at sign-up and on You. The rule is checked on the phone first. Too short
 * is still being typed, not a mistake, so it says nothing.
 */
export const useUsernameView = (
  username: string,
  availability: UsernameAvailabilityState,
  takenOnSubmit: string | null = null,
): UsernameView => {
  const { t } = useTranslation("onboarding");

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

  const ruleBreak = usernameRuleBreak(username);
  if (ruleBreak?.kind === "tooShort") return { kind: "idle" };
  if (ruleBreak) return { kind: "notAllowed", message: notAllowedMessage(ruleBreak) };
  if (takenOnSubmit && takenOnSubmit === normalizeUsername(username)) return { kind: "taken", suggestions: [] };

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
};
