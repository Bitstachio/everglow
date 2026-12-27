import type { AwayMessage } from "@/hooks/use-tell-if-left";
import i18n from "@/i18n/instance";
import { isApiError, isConnectionError } from "@/lib/api/errors";

/**
 * What someone reads when a report or a decision failed after they left its
 * page. It can show over any page, with other people looking on, so it never
 * says what or who was reported, or why the API refused. Without an answer, it
 * may have gone through.
 */
export const awayMessage = (kind: "report" | "decision", error: unknown): AwayMessage => {
  const t = i18n.getFixedT(null, "report");
  if (isConnectionError(error)) return { title: t(`away.${kind}Unconfirmed`), body: t(`away.${kind}UnconfirmedBody`) };
  const status = isApiError(error) ? error.status : undefined;
  // Trying a refusal again would only be refused again.
  const mayWorkAgain = status === undefined || status === 429 || status >= 500;
  return {
    title: t(`away.${kind}`),
    body: mayWorkAgain ? i18n.t("actions.tryAgain", { ns: "common" }) : undefined,
  };
};
