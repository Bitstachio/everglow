import { DotsThree } from "phosphor-react-native";
import { useTranslation } from "react-i18next";
import { RefreshControl, ScrollView, Text, View } from "react-native";
import { AppIcon } from "@/components/ui/app-icon";
import { Button } from "@/components/ui/button";
import { Display } from "@/components/ui/display";
import { EdgePrint } from "@/components/ui/edge-print";
import { IconButton } from "@/components/ui/icon-button";
import { IndexRow } from "@/components/ui/index-row";
import { BackButton, TopBar } from "@/components/ui/top-bar";
import { colorTokens } from "@/theme/tokens";
import { formatEventDay, formatEventRange } from "../lib/event-clock";
import { closedOn, neverOpened } from "../lib/invite-status";
import type { EventParticipantResponseDto, EventResponseDto } from "../types";
import { EventFaces } from "./event-faces";

type ClosedEventProps = {
  event: EventResponseDto;
  /** Empty while they load. */
  people: EventParticipantResponseDto[];
  /** It closed while on screen, or moments before. */
  closedJustNow: boolean;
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
        right={
          <IconButton testID="event-menu-button" accessibilityLabel={t("menu")} onPress={onOpenMenu}>
            <AppIcon icon={DotsThree} size="sm" color={colorTokens.text} />
          </IconButton>
        }
      />
      <ScrollView
        className="flex-1"
        contentContainerClassName="pb-8"
        refreshControl={
          <RefreshControl
            testID="event-detail-refresh"
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colorTokens.text}
            colors={[colorTokens.text]}
            progressBackgroundColor={colorTokens.sheet}
          />
        }
      >
        <View className="gap-2.5 px-5 pt-6">
          <Display className="text-text-2">{event.title}</Display>
          {description ? <Text className="font-sans text-body text-text">{description}</Text> : null}
          <EdgePrint>
            {!opened
              ? t("closed.edgeNeverOpened", { date: formatEventDay(event, event.galleryOpensAt) })
              : event.deactivatedAt
                ? t("closed.edgeCut", { range })
                : t("closed.edge", { range })}
          </EdgePrint>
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
        <View className="px-5 pb-1 pt-3">
          <Button testID="closed-event-leave" title={t("menuSheet.leave")} variant="secondary" onPress={onLeave} />
        </View>
      ) : null}
    </>
  );
};
