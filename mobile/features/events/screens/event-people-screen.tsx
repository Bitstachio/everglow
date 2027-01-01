import { Avatar } from "@/components/ui/avatar";
import { EdgePrint, EdgeValue } from "@/components/ui/edge-print";
import { FilmGrain } from "@/components/ui/film-grain";
import { AppIcon } from "@/components/ui/app-icon";
import { BottomSheet } from "@/components/ui/bottom-sheet/bottom-sheet";
import { IconButton } from "@/components/ui/icon-button";
import { Notice } from "@/components/ui/notice";
import { PersonRow } from "@/components/ui/person-row";
import { SafeAreaView } from "@/components/ui/safe-area-view";
import { ScreenState } from "@/components/ui/screen-state";
import { BackButton, TopBar } from "@/components/ui/top-bar";
import { BlockDialog } from "@/features/moderation/components/block-dialog";
import { colorTokens } from "@/theme/tokens";
import { Trans, useTranslation } from "react-i18next";
import { ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { UserPlus } from "phosphor-react-native";
import { ChangeRoleDialog } from "../components/change-role-dialog";
import { ROLE_KEY } from "../lib/role-labels";
import { MemberCapacityBar } from "../components/member-capacity-bar";
import { PersonMenu } from "../components/person-menu";
import { RemovePersonDialog } from "../components/remove-person-dialog";
import { RemovedPeople } from "../components/removed-people";
import { eventLoadFailed } from "../lib/event-load-failed";
import { useEventPeopleScreen } from "../hooks/use-event-people-screen";

/** People on this event. Tap someone else for their actions; your own row stays still. */
const EventPeopleScreen = () => {
  const { t } = useTranslation(["event", "common", "report"]);
  const insets = useSafeAreaInsets();
  const screen = useEventPeopleScreen();
  // Read on its own: calling `screen.onOpenPerson` would tie every row to the whole hook result,
  // and redraw them all each time a sheet opens or a role is picked.
  const { sheet, onOpenPerson } = screen;
  const personName = screen.person?.name || t("event:people.unknown");
  const dismissible = !(
    (sheet === "role" && screen.isChangingRole) ||
    (sheet === "block" && screen.blocking?.busy) ||
    (sheet === "remove" && screen.isRemoving)
  );

  if (screen.loadFailure) {
    return (
      <ScreenState
        {...eventLoadFailed({
          failure: screen.loadFailure,
          title: t("event:people.loadFailed"),
          onRetry: screen.onRetryLoad,
          retrying: screen.retryingLoad,
          onBack: screen.onBack,
        })}
      />
    );
  }

  if (screen.isLoading) return <ScreenState state="loading" onBack={screen.onBack} />;

  const shared = {
    testID: "people-person-sheet",
    visible: sheet !== null,
    onClose: screen.onCloseSheet,
    onClosed: screen.onSheetClosed,
    dismissible,
  };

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
        {screen.showFull ? (
          <Text className="mt-3 font-sans text-body text-text-2">{t("event:people.full")}</Text>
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
                onPress={isYou ? undefined : () => onOpenPerson(participant)}
              />
            );
          })}
        </View>

        <RemovedPeople people={screen.removedPeople} onLetBackIn={(userId) => void screen.onLetBackIn(userId)} />
      </ScrollView>

      {sheet === "role" ? (
        <BottomSheet key="people-person-sheet" {...shared} kind="task" title={t("event:role.change")}>
          {screen.person ? (
            <ChangeRoleDialog
              name={personName}
              username={screen.person.username}
              current={screen.person.accessLevel}
              selected={screen.draftAccess}
              busy={screen.isChangingRole}
              onSelect={screen.onSelectRole}
              onSave={screen.onSaveRole}
            />
          ) : null}
        </BottomSheet>
      ) : sheet === "person" ? (
        <BottomSheet key="people-person-sheet" {...shared} kind="action" accessibilityLabel={personName}>
          {screen.person ? (
            <PersonMenu
              person={screen.person}
              roleLabel={t(ROLE_KEY[screen.person.accessLevel])}
              showsPhotoCount={screen.showsPhotoCount}
              onChangeRole={screen.canChangeRole ? screen.onChangeRole : undefined}
              onReport={screen.onReportPerson}
              onBlock={screen.onBlockPerson}
              onUnblock={screen.onUnblockPerson}
              onRemove={screen.canRemovePerson ? screen.onRemovePerson : undefined}
            />
          ) : null}
        </BottomSheet>
      ) : (
        <BottomSheet
          key="people-person-sheet"
          {...shared}
          kind="confirm"
          accessibilityLabel={
            sheet === "block"
              ? t("report:block.edge", { name: personName })
              : t("event:remove.title", { name: personName.split(" ")[0] })
          }
        >
          {sheet === "block" && screen.blocking ? (
            <BlockDialog {...screen.blocking} onConfirm={screen.onConfirmBlock} onCancel={screen.onCancelBlock} />
          ) : null}

          {sheet === "remove" && screen.person ? (
            <RemovePersonDialog
              name={screen.person.name || t("event:people.unknown")}
              photoCount={screen.personPhotoCount}
              joining={screen.joining}
              busy={screen.isRemoving}
              photos={screen.removePhotos}
              onPickPhotos={screen.onPickRemovePhotos}
              onConfirm={screen.onConfirmRemove}
              onCancel={screen.onCancelRemove}
            />
          ) : null}
        </BottomSheet>
      )}

      {screen.notice ? <Notice message={screen.notice} style={{ bottom: insets.bottom + 24 }} /> : null}
      <FilmGrain />
    </SafeAreaView>
  );
};

export default EventPeopleScreen;
