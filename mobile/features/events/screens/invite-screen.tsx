import { BottomSheet } from "@/components/ui/bottom-sheet/bottom-sheet";
import { Button } from "@/components/ui/button";
import { OptionRow } from "@/components/ui/option-row";
import { PaperButton } from "@/components/ui/lab-paper";
import { PaperScreen } from "@/components/ui/paper-screen";
import { ScreenState } from "@/components/ui/screen-state";
import { DialogCard } from "@/components/ui/dialog-card";
import { Stamp } from "@/components/ui/stamp";
import { CloseButton, TopBar } from "@/components/ui/top-bar";
import { colorTokens } from "@/theme/tokens";
import { Trans, useTranslation } from "react-i18next";
import { ScrollView, Text, View } from "react-native";
import QRCode from "react-native-qrcode-svg";
import { EventInvite } from "../components/event-invite";
import { NotesAsk } from "@/features/notifications/components/notes-ask";
import { eventLoadFailed } from "../lib/event-load-failed";
import { useInviteScreen } from "../hooks/use-invite-screen";

/** 05.1–05.7 The invite: what an organizer sends so people can join the roll. */
const InviteScreen = () => {
  const { t } = useTranslation(["invite", "common"]);
  const {
    invite,
    invitationUrl,
    justCreated,
    shut,
    heldBack,
    notReset,
    full,
    isLoading,
    loadFailure,
    retryingLoad,
    reset,
    onSelectKind,
    onShare,
    onReset,
    onSelectResetKind,
    onCloseReset,
    onConfirmReset,
    onRetry,
    onClose,
  } = useInviteScreen();

  // Nothing to put on the table: the app's failed load, with Back to close.
  if (loadFailure) {
    return (
      <ScreenState
        {...eventLoadFailed({
          failure: loadFailure,
          title: t("loadFailed"),
          onRetry,
          retrying: retryingLoad,
          onBack: onClose,
        })}
      />
    );
  }

  return (
    <PaperScreen>
      <TopBar
        tone="paper"
        title={t("edge")}
        left={<CloseButton testID="invite-close" accessibilityLabel={t("close")} onPress={onClose} tone="paper" />}
      />
      {isLoading || !invite ? (
        <View testID="invite-loading" className="flex-1 bg-paper" />
      ) : shut ? (
        <ScrollView className="flex-1" contentContainerClassName="flex-grow pb-6">
          {/* No one new comes in: the invite lies dimmed under a stamp that says why (05.6–05.7). */}
          <View className="min-h-80 flex-1 opacity-55">
            <EventInvite {...invite} />
          </View>
          <View className="h-26">
            <Stamp title={shut.stamp} subtitle={shut.stampLine} className="absolute right-14.5 top-2" />
          </View>
          <Text className="mt-8 px-5 font-sans text-body text-paper-ink-2">
            <Trans
              t={t}
              i18nKey={shut.body}
              values={{ date: shut.date }}
              components={{ value: <Text className="font-sans-semibold text-paper-ink" /> }}
            />
          </Text>
        </ScrollView>
      ) : (
        <ScrollView testID="invite-scroll" className="flex-1" contentContainerClassName="grow">
          <EventInvite
            {...invite}
            onSelect={onSelectKind}
            action={
              // Reset stops the current QR and link working, so it sits quietly under the code, away from Share.
              invitationUrl ? <PaperButton quiet title={t("reset.cta")} onPress={onReset} /> : undefined
            }
            code={
              invitationUrl ? (
                <QRCode
                  value={invitationUrl}
                  size={210}
                  color={colorTokens.paperInk}
                  backgroundColor={colorTokens.paper}
                />
              ) : undefined
            }
          />
        </ScrollView>
      )}
      {invite && invitationUrl ? (
        <View className="gap-3 px-5 pb-footer pt-2">
          {notReset ? <Text className="font-sans text-body text-paper-ink">{t("reset.notReset")}</Text> : null}
          {full ? <Text className="font-sans text-body text-paper-ink">{full}</Text> : null}
          <Button tone="paper" title={t("share.cta")} onPress={() => void onShare()} />
        </View>
      ) : null}
      {invite && heldBack ? (
        <View className="gap-3 px-5 pb-footer pt-2">
          <Text className="font-sans text-body text-paper-ink">{t("reset.heldBack")}</Text>
          <Button tone="paper" title={t("common:actions.retry")} isLoading={retryingLoad} onPress={onRetry} />
        </View>
      ) : null}

      <BottomSheet
        visible={reset.visible}
        onClose={onCloseReset}
        kind="confirm"
        accessibilityLabel={t("reset.title")}
        dismissible={!reset.isResetting}
      >
        <DialogCard
          title={t("reset.title")}
          actions={
            <>
              <Button title={t("reset.confirm")} isLoading={reset.isResetting} onPress={onConfirmReset} />
              <Button
                title={t("reset.cancel")}
                variant="secondary"
                disabled={reset.isResetting}
                onPress={onCloseReset}
              />
            </>
          }
        >
          {/* Choices first: with large text the words alone fill a small phone, and this can't be undone. */}
          <View className="-mt-2">
            <View accessibilityRole="radiogroup">
              {reset.choices.map((choice) => (
                <OptionRow
                  key={choice.key}
                  title={choice.title}
                  description={choice.description}
                  selected={reset.choice === choice.key}
                  disabled={reset.isResetting}
                  onPress={() => onSelectResetKind(choice.key)}
                />
              ))}
            </View>
            <Text className="mt-3 font-sans text-body text-text-2">{reset.body}</Text>
          </View>
        </DialogCard>
      </BottomSheet>
      <NotesAsk after={justCreated ? "created" : null} />
    </PaperScreen>
  );
};

export default InviteScreen;
