import { DotsThree } from "phosphor-react-native";
import { useTranslation } from "react-i18next";
import { RefreshControl, ScrollView, View } from "react-native";
import { AppIcon } from "@/components/ui/app-icon";
import { Display } from "@/components/ui/display";
import { EdgePrint } from "@/components/ui/edge-print";
import { IconButton } from "@/components/ui/icon-button";
import { IndexRow } from "@/components/ui/index-row";
import { BackButton, TopBar } from "@/components/ui/top-bar";
import { colorTokens } from "@/theme/tokens";
import { formatEventDay, formatEventRange } from "../lib/event-clock";
import { closedOn } from "../lib/invite-status";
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
};

/** A closed event's page: its photos are gone; the event and its people stay. */
export const ClosedEvent = ({
  event,
  people,
  closedJustNow,
  refreshing,
  onRefresh,
  onBack,
  onOpenMenu,
  onOpenPeople,
}: ClosedEventProps) => {
  const { t } = useTranslation(["event", "common"]);
  const removedOn = closedOn(event);
  const range = formatEventRange(event, event.galleryOpensAt, removedOn);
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
        refreshControl={<RefreshControl testID="event-detail-refresh" refreshing={refreshing} onRefresh={onRefresh} />}
      >
        <View className="gap-2.5 px-5 pt-6">
          <Display className="text-text-2">{event.title}</Display>
          <EdgePrint>{event.deactivatedAt ? t("closed.edgeCut", { range }) : t("closed.edge", { range })}</EdgePrint>
        </View>
        <View className="mt-8 px-5">
          <IndexRow
            first
            label={t("closed.whoWasThere")}
            value={String(event.usage.members)}
            picture={<EventFaces people={people} count={event.usage.members} on="ground" />}
            onPress={onOpenPeople}
          />
        </View>
      </ScrollView>
    </>
  );
};
