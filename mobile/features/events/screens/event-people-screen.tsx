import { Avatar } from "@/components/ui/avatar";
import { EdgePrint, EdgeValue } from "@/components/ui/edge-print";
import { FilmGrain } from "@/components/ui/film-grain";
import { AppIcon } from "@/components/ui/app-icon";
import { IconButton } from "@/components/ui/icon-button";
import { PersonRow } from "@/components/ui/person-row";
import { SafeAreaView } from "@/components/ui/safe-area-view";
import { Spinner } from "@/components/ui/spinner";
import { BackButton, TopBar } from "@/components/ui/top-bar";
import { colorTokens } from "@/theme/tokens";
import { Trans, useTranslation } from "react-i18next";
import { ScrollView, View } from "react-native";
import { UserPlus } from "phosphor-react-native";
import { ROLE_KEY } from "../components/event-people-list";
import { MemberCapacityBar } from "../components/member-capacity-bar";
import { useEventPeopleScreen } from "../hooks/use-event-people-screen";

/** People on this event. Layout only — rows are not actionable yet. */
const EventPeopleScreen = () => {
  const { t } = useTranslation(["event", "common"]);
  const screen = useEventPeopleScreen();

  if (screen.isLoading) {
    return (
      <View className="flex-1 items-center justify-center bg-ground">
        <Spinner label={t("common:actions.loading")} />
      </View>
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-ground">
      <TopBar
        title={t("event:people.title")}
        left={<BackButton accessibilityLabel={t("common:actions.back")} onPress={screen.onBack} />}
        right={
          screen.showInvite ? (
            <IconButton accessibilityLabel={t("event:people.invite")} onPress={screen.onInvite}>
              <AppIcon icon={UserPlus} size="sm" color={colorTokens.text} />
            </IconButton>
          ) : undefined
        }
      />

      <ScrollView testID="event-people" className="flex-1" contentContainerClassName="px-5 pb-8 pt-4">
        <EdgePrint>
          {screen.memberLimit === null ? (
            <Trans
              t={t}
              i18nKey="event:people.countUnlimited"
              values={{ count: screen.memberCount }}
              components={{ value: <EdgeValue>{null}</EdgeValue> }}
            />
          ) : (
            <Trans
              t={t}
              i18nKey="event:people.count"
              values={{ count: screen.memberCount, limit: screen.memberLimit }}
              components={{ value: <EdgeValue>{null}</EdgeValue> }}
            />
          )}
        </EdgePrint>

        {screen.memberLimit !== null ? (
          <MemberCapacityBar used={screen.memberCount} limit={screen.memberLimit} />
        ) : null}

        <View className="mt-8">
          {screen.participants.map((participant) => {
            const isYou = participant.userId === screen.currentUserId;
            const name = participant.name || t("event:people.unknown");
            return (
              <PersonRow
                key={participant.userId}
                avatar={<Avatar userId={participant.userId} name={participant.name} uri={participant.avatarUrl} />}
                name={isYou ? t("event:people.you", { name }) : name}
                roleLabel={t(ROLE_KEY[participant.accessLevel])}
                disabled
              />
            );
          })}
        </View>
      </ScrollView>

      <FilmGrain />
    </SafeAreaView>
  );
};

export default EventPeopleScreen;
