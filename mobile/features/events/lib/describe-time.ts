import type { TFunction } from "i18next";
import type { EventResponseDto } from "../types";
import { formatEventDay } from "./event-clock";
import { eventStatus } from "./event-page";
import { eventTime } from "./events";

/** The timing line of an event, in the `home` copy. */
export const describeTime = (t: TFunction<"home">, event: EventResponseDto, now: Date): string => {
  const descriptor = eventTime(event, now);
  switch (descriptor.kind) {
    case "closingSoon":
      return t("time.left", { hours: descriptor.hours, minutes: descriptor.minutes });
    case "closesOn":
      return t("time.until", { date: formatEventDay(event, descriptor.iso, now) });
    case "open":
      return t(`event.status.${eventStatus(event)}`);
    case "opensOn":
      return t("time.opensAt", { when: formatEventDay(event, descriptor.day, now) });
    case "closedOn":
      return t("time.closedOn", { date: formatEventDay(event, descriptor.iso, now) });
  }
};
