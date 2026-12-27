import { useTranslation } from "react-i18next";
import { ScrollView, Text, View } from "react-native";
import { Button } from "@/components/ui/button";
import { Display } from "@/components/ui/display";
import { EdgePrint } from "@/components/ui/edge-print";
import { IndexRow } from "@/components/ui/index-row";
import { RefreshControl } from "@/components/ui/refresh-control";
import { BackButton, TopBar } from "@/components/ui/top-bar";
import { MaxTextScale } from "@/constants/text-scale";
import { formatEventDay, formatEventRange } from "../lib/event-clock";
import { closedOn, neverOpened, saysPhotosAreRemoved } from "../lib/invite-status";
import type { EventParticipantResponseDto, EventResponseDto } from "../types";
import { EventFaces } from "./event-faces";
import { EventMenuButton } from "./event-menu-button";

type ClosedEventProps = {
  event: EventResponseDto;
  /** Empty while they load. */
  people: EventParticipantResponseDto[];
  /** It closed while on screen, or moments before. */
  closedJustNow: boolean;
  /** Reports that wait for this organizer; 0 for everyone else. */
  reportsToCheck: number;
  refreshing: boolean;
  onRefresh: () => void;
  onBack: () => void;
  onOpenMenu: () => void;
  onOpenPeople: () => void;
  /** Left out for a last organizer who is alone: there is nobody to hand the event to. */
  onLeave?: () => void;
};

/**
 * A closed event's page: its photos are gone; the event and its people stay.
 * Leaving is what most people still do here, so it is on the page, not in the menu.
 */
export const ClosedEvent = ({
  event,
  people,
  closedJustNow,
  reportsToCheck,
  refreshing,
  onRefresh,
  onBack,
  onOpenMenu,
  onOpenPeople,
  onLeave,
}: ClosedEventProps) => {
  const { t } = useTranslation(["event", "common"]);
  const removedOn = closedOn(event);
  const description = event.description?.trim();
  const opened = !neverOpened(event);
  const range = opened ? formatEventRange(event, event.galleryOpensAt, removedOn) : null;
  return (
    <>
      <TopBar
        title={closedJustNow ? t("closed.justNow") : t("closed.top", { date: formatEventDay(event, removedOn) })}
        left={<BackButton accessibilityLabel={t("common:actions.back")} onPress={onBack} />}
        right={<EventMenuButton toCheck={reportsToCheck} onPress={onOpenMenu} />}
      />
      <ScrollView
        className="flex-1"
        contentContainerClassName="pb-8"
        refreshControl={<RefreshControl testID="event-detail-refresh" refreshing={refreshing} onRefresh={onRefresh} />}
      >
        <View className="gap-2.5 px-5 pt-4">
          <Display maxFontSizeMultiplier={MaxTextScale.bigName} className="text-text-2">
            {event.title}
          </Display>
          {description ? <Text className="font-sans text-body text-text">{description}</Text> : null}
          <EdgePrint>
            {!opened
              ? t("closed.edgeNeverOpened", { date: formatEventDay(event, event.galleryOpensAt) })
              : event.deactivatedAt
                ? t("closed.edgeCut", { range })
                : t("closed.edge", { range })}
          </EdgePrint>
          {saysPhotosAreRemoved(event) ? (
            <Text className="font-sans text-body text-text">{t("closed.photosRemoved")}</Text>
          ) : null}
        </View>
        <View className="mt-8 px-5">
          <IndexRow
            first
            label={opened ? t("closed.whoWasThere") : t("menuSheet.people")}
            value={String(event.usage.members)}
            picture={<EventFaces people={people} count={event.usage.members} on="ground" />}
            onPress={onOpenPeople}
          />
        </View>
      </ScrollView>
      {onLeave ? (
        <View className="px-5 pb-footer pt-3">
          <Button testID="closed-event-leave" title={t("menuSheet.leave")} variant="secondary" onPress={onLeave} />
        </View>
      ) : null}
    </>
  );
};
