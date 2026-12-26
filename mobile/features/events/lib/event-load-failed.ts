import type { ScreenStateProps } from "@/components/ui/screen-state";
import type { LoadFailure } from "@/hooks/use-load-failure";
import i18n from "@/i18n/instance";
import { router } from "expo-router";

type EventLoadFailed = {
  failure: LoadFailure;
  /** What failed, when trying again can help. */
  title: string;
  onRetry: () => void;
  retrying: boolean;
  onBack: () => void;
};

/**
 * What `ScreenState` says when an event's page didn't load. When the API has no
 * event to open for this person, it says so with the way Home, since trying
 * again can't help. The answer doesn't say why someone isn't in the event, so
 * neither does this.
 */
export const eventLoadFailed = ({ failure, title, onRetry, retrying, onBack }: EventLoadFailed): ScreenStateProps =>
  failure.refused
    ? {
        state: "error",
        edge: i18n.t("gone.edge", { ns: "event" }),
        title: i18n.t("gone.title", { ns: "event" }),
        message: i18n.t("gone.body", { ns: "event" }),
        retryLabel: i18n.t("gone.back", { ns: "event" }),
        onRetry: () => router.dismissTo("/events"),
        onBack,
      }
    : { state: "error", title, message: failure.message, offline: failure.offline, onRetry, retrying, onBack };
