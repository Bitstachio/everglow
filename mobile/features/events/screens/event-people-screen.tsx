import { Avatar } from "@/components/ui/avatar";
import { EdgePrint, EdgeValue } from "@/components/ui/edge-print";
import { FilmGrain } from "@/components/ui/film-grain";
import { AppIcon } from "@/components/ui/app-icon";
import { BottomSheet } from "@/components/ui/bottom-sheet/bottom-sheet";
import { IconButton } from "@/components/ui/icon-button";
import { PersonRow } from "@/components/ui/person-row";
import { SafeAreaView } from "@/components/ui/safe-area-view";
import { ScreenState } from "@/components/ui/screen-state";
import { BackButton, TopBar } from "@/components/ui/top-bar";
import { BlockDialog } from "@/features/moderation/components/block-dialog";
import { colorTokens } from "@/theme/tokens";
import { Trans, useTranslation } from "react-i18next";
import { ScrollView, View } from "react-native";
import { UserPlus } from "phosphor-react-native";
import { ChangeRoleDialog } from "../components/change-role-dialog";
import { ROLE_KEY } from "../components/event-people-list";
import { MemberCapacityBar } from "../components/member-capacity-bar";
import { PersonMenu } from "../components/person-menu";
import { PromoteOrganizerDialog } from "../components/promote-organizer-dialog";
import { RemovePersonDialog } from "../components/remove-person-dialog";
import { useEventPeopleScreen } from "../hooks/use-event-people-screen";

/** People on this event. Tap someone else for their actions; your own row stays still. */
const EventPeopleScreen = () => {
  const { t } = useTranslation(["event", "common"]);
  const screen = useEventPeopleScreen();
  const sheetTitle =
    screen.sheet === "role"
      ? t("event:role.change")
      : screen.sheet === "promote"
        ? t("event:role.promoteTitle")
        : undefined;

  if (screen.loadError) {
    return (
      <ScreenState
        state="error"
        title={t("event:people.loadFailed")}
        message={screen.loadError}
        retryLabel={t("common:actions.retry")}
        onRetry={screen.onRetryLoad}
        retrying={screen.retryingLoad}
        onBack={screen.onBack}
      />
    );
  }

  if (screen.isLoading) return <ScreenState state="loading" />;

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
                name={name}
                youMark={isYou ? t("event:people.youMark") : undefined}
                roleLabel={t(ROLE_KEY[participant.accessLevel])}
                disabled={isYou}
                onPress={isYou ? undefined : () => screen.onOpenPerson(participant)}
              />
            );
          })}
        </View>
      </ScrollView>

      <BottomSheet
        testID="people-person-sheet"
        visible={screen.sheet !== null}
        title={sheetTitle}
        onClose={screen.onCloseSheet}
        onClosed={screen.onSheetClosed}
      >
        {screen.sheet === "person" && screen.person ? (
          <PersonMenu
            person={screen.person}
            roleLabel={t(ROLE_KEY[screen.person.accessLevel])}
            onChangeRole={screen.canChangeRole ? screen.onChangeRole : undefined}
            onReport={screen.onReportPerson}
            onBlock={screen.onBlockPerson}
            onUnblock={screen.onUnblockPerson}
            onRemove={screen.canRemovePerson ? screen.onRemovePerson : undefined}
          />
        ) : null}

        {screen.sheet === "role" && screen.person ? (
          <ChangeRoleDialog
            current={screen.person.accessLevel}
            selected={screen.draftAccess}
            busy={screen.isChangingRole}
            onSelect={screen.onSelectRole}
            onSave={screen.onSaveRole}
          />
        ) : null}

        {screen.sheet === "promote" && screen.person ? (
          <PromoteOrganizerDialog
            name={screen.person.name || t("event:people.unknown")}
            username={screen.person.username}
            busy={screen.isChangingRole}
            onConfirm={screen.onConfirmPromote}
            onCancel={screen.onCancelPromote}
          />
        ) : null}

        {screen.sheet === "block" && screen.blocking ? (
          <BlockDialog
            name={screen.blocking.name}
            busy={screen.blocking.busy}
            error={screen.blocking.error}
            onConfirm={screen.onConfirmBlock}
            onCancel={screen.onCancelBlock}
          />
        ) : null}

        {screen.sheet === "remove" && screen.person ? (
          <RemovePersonDialog
            name={screen.person.name || t("event:people.unknown")}
            frameCount={screen.person.photoCount}
            busy={screen.isRemoving}
            onConfirm={screen.onConfirmRemove}
            onCancel={screen.onBackToPerson}
          />
        ) : null}
      </BottomSheet>

      <FilmGrain />
    </SafeAreaView>
  );
};

export default EventPeopleScreen;
