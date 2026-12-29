import { useAuth } from "@/context/auth-context";
import { useTranslation } from "react-i18next";
import { useEventsQuery } from "../api/queries";
import { memberRole } from "../lib/event-page";
import { groupEvents } from "../lib/events";
import { hasEnded } from "../lib/invite-status";
import type { Event, UserLimitsResponseDto } from "../types";

/**
 * When the account already runs as many events as its plan allows. Every
 * number comes from `GET /users/me/limits`; null while there is still room.
 *
 * `hitLimit` is set when a create was refused with `ACTIVE_EVENT_LIMIT_REACHED`,
 * in case the limits were read before another event was created elsewhere.
 *
 * An event you created still counts after you left it, and the API never names
 * it (docs/event-quotas.md), so those are only counted: what the limits count
 * and the list doesn't have. While `isReading` either may be out of date.
 */
export const useEventLimit = (
  limits: UserLimitsResponseDto | undefined,
  { hitLimit, isReading }: { hitLimit: boolean; isReading: boolean },
) => {
  const { t } = useTranslation("create");
  const { user } = useAuth();
  const { data: events, isFetching } = useEventsQuery(user?.id);

  const limit = limits?.limits.activeEvents ?? null;
  if (!limits || limit === null) return null;
  const used = limits.usage.activeEvents;
  if (used < limit && !hitLimit) return null;

  // Events you started that still count; the one that frees a spot comes first. One
  // an organizer ended freed its spot then, though its photos stay for a last day.
  const next = limits.nextClosingEvent;
  const { live, upcoming } = groupEvents(
    (events ?? []).filter((event) => event.creatorId === user?.id && !hasEnded(event)),
  );
  const running = [...live, ...upcoming];
  const rolls: Event[] = next
    ? [...running.filter((event) => event.id === next.id), ...running.filter((event) => event.id !== next.id)]
    : running;
  // They can't end one they left, or where they aren't an organizer any more.
  const canEndOne = !events || running.some((event) => memberRole(event) === "organizer");
  // Over the limit, ending one isn't enough to start a new one.
  const endingOneIsEnough = canEndOne && used <= limit;
  const notInList = events && !isFetching && !isReading ? Math.max(used - running.length, 0) : 0;

  return {
    edge: t("full.edge", { plan: t(`full.plans.${limits.plan}`), used, limit }),
    title: t("full.title"),
    runs: t(`full.runs.${limits.plan}`, { count: limit }),
    frees: endingOneIsEnough ? t("full.frees", { count: limit }) : t("full.freesLater"),
    left: notInList > 0 ? t("full.left", { count: notInList }) : null,
    events: rolls,
  };
};
