import { BottomSheet } from "@/components/ui/bottom-sheet/bottom-sheet";
import { Button } from "@/components/ui/button";
import { OptionRow } from "@/components/ui/option-row";
import { PaperButton } from "@/components/ui/lab-paper";
import { SafeAreaView } from "@/components/ui/safe-area-view";
import { DialogCard } from "@/components/ui/dialog-card";
import { Stamp } from "@/components/ui/stamp";
import { CloseButton, TopBar } from "@/components/ui/top-bar";
import { colorTokens } from "@/theme/tokens";
import { Trans, useTranslation } from "react-i18next";
import { ScrollView, Text, View } from "react-native";
import QRCode from "react-native-qrcode-svg";
import { EventInvite } from "../components/event-invite";
import { useInviteScreen } from "../hooks/use-invite-screen";

/** 05.1–05.7 The invite: what an organizer sends so people can join the roll. */
const InviteScreen = () => {
  const { t } = useTranslation("invite");
  const {
    edge,
    invite,
    readyStamp,
    goToEvent,
    invitationUrl,
    shut,
    isLoading,
    isError,
    reset,
    onSelectKind,
    onShare,
    onReset,
    onSelectResetKind,
    onCloseReset,
    onConfirmReset,
    onRetry,
    onGoToEvent,
    onClose,
  } = useInviteScreen();

  return (
    <SafeAreaView className="flex-1 bg-paper">
      <TopBar
        tone="paper"
        title={edge ?? undefined}
        left={
          invite && invitationUrl ? (
            <PaperButton title={t("reset.cta")} onPress={onReset} accessibilityLabel={t("reset.a11y")} />
          ) : undefined
        }
        right={<CloseButton testID="invite-close" accessibilityLabel={t("close")} onPress={onClose} tone="paper" />}
      />
      {isError ? (
        <View className="items-start gap-2 px-5 pt-4">
          <Text className="font-sans text-body text-paper-ink-2">{t("loadFailed")}</Text>
          <PaperButton title={t("retry")} onPress={onRetry} />
        </View>
      ) : isLoading || !invite ? (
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
              i18nKey={`${shut.state}.body`}
              values={{ date: shut.date }}
              components={{ value: <Text className="font-sans-semibold text-paper-ink" /> }}
            />
          </Text>
        </ScrollView>
      ) : (
        <View className="flex-1">
          <EventInvite
            {...invite}
            onSelect={onSelectKind}
            stamp={readyStamp ? <Stamp title={readyStamp} /> : undefined}
            action={
              invitationUrl ? (
                <PaperButton title={t("share.cta")} mark="↗" onPress={() => void onShare()} />
              ) : undefined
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
        </View>
      )}

      {goToEvent ? (
        <View className="px-5 pb-1 pt-3">
          <Button testID="invite-go-to-event" title={goToEvent} mark="▸" onPress={onGoToEvent} />
        </View>
      ) : null}

      <BottomSheet visible={reset.visible} onClose={onCloseReset}>
        <DialogCard title={t("reset.title")} body={reset.body}>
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
          <Button title={t("reset.confirm")} mark="↻" isLoading={reset.isResetting} onPress={onConfirmReset} />
          <Button
            title={t("reset.cancel")}
            variant="secondary"
            mark="‹"
            disabled={reset.isResetting}
            onPress={onCloseReset}
          />
        </DialogCard>
      </BottomSheet>
    </SafeAreaView>
  );
};

export default InviteScreen;
