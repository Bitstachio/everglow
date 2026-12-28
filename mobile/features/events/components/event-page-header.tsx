import type { ReactNode } from "react";
import { Trans, useTranslation } from "react-i18next";
import { View } from "react-native";
import { EdgeValue } from "@/components/ui/edge-print";
import { bandStock, bandTime, isEventLastDay, storagePair, type Duration, type EventStage } from "../lib/event-page";
import type { EventParticipantResponseDto, EventResponseDto } from "../types";
import { formatEventDay } from "../lib/event-clock";
import { endedWithoutPhotos, hasEnded } from "../lib/invite-status";
import { formatStorageBytes } from "../utils";
import { EventHeader } from "./event-header";
import { EventNotice } from "./event-notice";
import { EventStatsBar } from "./event-stats-bar/event-stats-bar";

const value = <EdgeValue>{null}</EdgeValue>;

type EventPageHeaderProps = {
  event: EventResponseDto;
  /** Empty while they load. */
  people: EventParticipantResponseDto[];
  stage: EventStage;
  now: Date;
  isFull: boolean;
  /** Undefined while photos are being selected. */
  onPeople?: () => void;
  onOpenRules: () => void;
  /** The gallery's own heading, under the event's. */
  children: ReactNode;
};

/** The head of the event's page: its cover and name, the band of facts, and any notice about it. */
export const EventPageHeader = ({
  event,
  people,
  stage,
  now,
  isFull,
  onPeople,
  onOpenRules,
  children,
}: EventPageHeaderProps) => {
  const { t } = useTranslation("event");

  const describe = (duration: Duration) =>
    duration.kind === "days"
      ? t("duration.days", { count: duration.days })
      : duration.hours > 0
        ? t("duration.hoursMinutes", { hours: duration.hours, minutes: duration.minutes })
        : t("duration.minutes", { minutes: duration.minutes });

  const time = bandTime(event, now);
  const stock = bandStock(stage);
  const used = formatStorageBytes(Number(event.usage.storageBytes));

  const stockText =
    stock.kind === "hidden" ? (
      t("band.hidden")
    ) : event.limits.storageBytes === null ? (
      <Trans t={t} i18nKey="band.storageNoLimit" values={{ used }} components={{ value }} />
    ) : (
      <Trans
        t={t}
        i18nKey="band.storage"
        values={storagePair(Number(event.usage.storageBytes), Number(event.limits.storageBytes))}
        components={{ value }}
      />
    );

  const timeText =
    time.kind === "opensIn" ? (
      <Trans t={t} i18nKey="band.opensIn" values={{ time: describe(time.duration) }} components={{ value }} />
    ) : time.kind === "left" ? (
      <Trans t={t} i18nKey="band.left" values={{ time: describe(time.duration) }} components={{ value }} />
    ) : (
      t(`band.${time.kind}`)
    );

  const subText = (closesAt: string) => {
    const when = formatEventDay(event, closesAt);
    if (stage === "upcoming") return t("sub.upcoming", { opens: formatEventDay(event, event.galleryOpensAt), when });
    // Suspended: its photos are hidden, so nothing is said about them.
    if (stage === "suspended") return t("sub.untilOnly", { when });
    return endedWithoutPhotos(event) ? null : t("sub.until", { when });
  };
  const sub = event.galleryClosesAt ? subText(event.galleryClosesAt) : null;

  return (
    <View>
      <EventHeader
        eventId={event.id}
        uri={stage === "suspended" ? null : event.coverUrl}
        title={event.title}
        description={event.description?.trim()}
        sub={sub}
        dim={stage === "upcoming"}
      />
      <EventStatsBar
        stock={stockText}
        time={timeText}
        people={people}
        count={event.usage.members}
        peopleLabel={t("band.peopleLabel", { count: event.usage.members })}
        onPeople={onPeople}
        circleTime={isEventLastDay(event, now)}
        circleStock={isFull}
      />
      {hasEnded(event) && (stage === "open" || stage === "empty") ? (
        <EventNotice
          edge={t("notice.endedEdge")}
          body={t(stage === "empty" ? "notice.endedBodyEmpty" : "notice.endedBody")}
        />
      ) : null}
      {stage === "underReview" ? <EventNotice edge={t("notice.reviewEdge")} body={t("notice.reviewBody")} /> : null}
      {stage === "suspended" ? (
        <EventNotice
          pencil
          edge={t("notice.suspendedEdge")}
          body={t("notice.suspendedBody")}
          more={{ title: t("notice.whatThisMeans"), onPress: onOpenRules }}
        />
      ) : null}
      {children}
    </View>
  );
};
