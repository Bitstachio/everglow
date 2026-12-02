import { useAuth } from "@/context/auth-context";
import { useTranslation } from "react-i18next";
import { useEventsQuery } from "../api/queries";
import { groupEvents } from "../lib/events";
import type { Event, UserLimitsResponseDto } from "../types";

/**
 * When the account already runs as many events as its plan allows. Every
 * number comes from `GET /users/me/limits`; null while there is still room.
 *
 * `hitLimit` is set when a create was refused with `ACTIVE_EVENT_LIMIT_REACHED`,
 * in case the limits were read before another event was created elsewhere.
 */
export const useEventLimit = (limits: UserLimitsResponseDto | undefined, hitLimit: boolean) => {
  const { t } = useTranslation("create");
  const { user } = useAuth();
  const { data: events = [] } = useEventsQuery(user?.id);

  const limit = limits?.limits.activeEvents ?? null;
  if (!limits || limit === null) return null;
  const used = limits.usage.activeEvents;
  if (used < limit && !hitLimit) return null;

  // Events you started that still count; the one that frees a spot comes first.
  const next = limits.nextClosingEvent;
  const { live, upcoming } = groupEvents(events.filter((event) => event.creatorId === user?.id));
  const running = [...live, ...upcoming];
  const rolls: Event[] = next
    ? [...running.filter((event) => event.id === next.id), ...running.filter((event) => event.id !== next.id)]
    : running;

  return {
    edge: t("full.edge", { plan: t(`full.plans.${limits.plan}`), used, limit }),
    title: t("full.title"),
    runs: t(`full.runs.${limits.plan}`, { count: limit }),
    frees: t("full.frees"),
    events: rolls,
  };
};
