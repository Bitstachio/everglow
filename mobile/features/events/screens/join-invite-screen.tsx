import { Button } from "@/components/ui/button";
import { Circled } from "@/components/ui/circled";
import { Display, Wordmark } from "@/components/ui/display";
import { PaperScreen } from "@/components/ui/paper-screen";
import { PencilNote } from "@/components/ui/pencil-note";
import { ScreenState } from "@/components/ui/screen-state";
import { fitsUnderStamp, Stamp } from "@/components/ui/stamp";
import { BackButton, TopBar } from "@/components/ui/top-bar";
import { isLaunchScreenUp } from "@/components/launch-screen";
import { useAfter } from "@/hooks/use-after";
import type { TFunction } from "i18next";
import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { AccessibilityInfo, Platform, ScrollView, Text, useWindowDimensions, View } from "react-native";
import Animated, { FadeIn, ReduceMotion } from "react-native-reanimated";
import { EventInvite } from "../components/event-invite";
import { SLOW_AFTER_MS, useJoinInviteScreen, type JoinRefusal } from "../hooks/use-join-invite-screen";

/** The ring drawn around the seal's words, the same one every time. */
const SEAL_SEED = 3;

/** A fade isn't movement, so it stays with Reduce Motion on. */
const FADE_MS = 200;
const FADE_IN = FadeIn.duration(FADE_MS).reduceMotion(ReduceMotion.Never);

/**
 * The invite's paper with everything on it. After the dark page it fades in
 * over the same dark, unless the launch screen is fading out over it. While the
 * paper stays, what is on it changes without a fade. It takes no press before
 * it is fully there.
 */
const InvitePaper = ({ afterDark, children }: { afterDark: boolean; children: ReactNode }) => {
  const [fades] = useState(() => afterDark && !isLaunchScreenUp());
  const isThere = useAfter(FADE_MS, fades) || !fades;
  return (
    // Not on the view that fades: Reanimated draws every frame with the props that view had at the start, so its
    // last frame can bring "none" back for good.
    <View pointerEvents={isThere ? "auto" : "none"} className="flex-1 bg-ground">
      <Animated.View testID="invite-paper" entering={fades ? FADE_IN : undefined} style={{ flex: 1 }}>
        <PaperScreen>{children}</PaperScreen>
      </Animated.View>
    </View>
  );
};

type RefusalFacts = {
  organizer: string | null;
  memberLimit: number | null;
  closedOn: string | null;
  neverOpened: boolean;
};

/** Why a returned invite doesn't let them in: the reason on its stamp, and one message. */
const refusalCopy = (
  t: TFunction<"join">,
  refusal: JoinRefusal,
  { organizer, memberLimit, closedOn, neverOpened }: RefusalFacts,
): { stamp: string; message: string } => {
  switch (refusal) {
    case "EVENT_MEMBER_LIMIT_REACHED":
      return {
        stamp: t("refused.full.stamp"),
        message: !memberLimit
          ? t("refused.full.bodyNoLimit")
          : organizer
            ? t("refused.full.body", { organizer, limit: memberLimit })
            : t("refused.full.bodyNoOrganizer", { limit: memberLimit }),
      };
    case "NOT_VALID":
      return { stamp: t("refused.notValid.stamp"), message: t("refused.notValid.body") };
    case "REMOVED_FROM_EVENT":
      return { stamp: t("refused.removed.stamp"), message: t("refused.removed.body") };
    case "EVENT_GALLERY_CLOSED":
      return {
        stamp: t("refused.closed.stamp"),
        message: !closedOn
          ? t("refused.closed.bodyNoDate")
          : t(neverOpened ? "refused.closed.bodyNeverOpened" : "refused.closed.body", { date: closedOn }),
      };
    case "EVENT_UNDER_REVIEW":
      return { stamp: t("refused.onHold.stamp"), message: t("refused.onHold.body") };
    case "EVENT_SUSPENDED":
      return { stamp: t("refused.suspended.stamp"), message: t("refused.suspended.body") };
    case "ORGANIZER_BLOCKED_BY_CALLER":
      return {
        stamp: t("refused.blocked.stamp"),
        message: t("refused.blocked.body", { organizer: organizer ?? t("open.theOrganizer") }),
      };
  }
};

/**
 * A refusal's stamp is the screen's one mark: about 60% of the width, and no
 * taller than a third of the screen so the message still fits under it.
 */
const refusalStampSize = (width: number, height: number) => Math.round(Math.min(width * 0.6, height * 0.3));

/** The invite and what is said about it. With large text it scrolls, so the buttons below stay in view. */
const InviteBody = ({ children }: { children: ReactNode }) => (
  <ScrollView testID="invite-body" className="flex-1" contentContainerClassName="grow" alwaysBounceVertical={false}>
    {children}
  </ScrollView>
);

/**
 * 06.4–06.13 The invite someone opens before joining: whose event it is,
 * its date and how long its photos stay, or, returned and dimmed, why
 * it doesn't admit them. Until that is known the page is plain and dark, never
 * an empty invite. Signed out, it shows the name, host and day with the
 * two ways in, and is sealed (06.3) when those take long or can't load. An
 * invite that doesn't work says so before anyone makes an account for it.
 */
const JoinInviteScreen = () => {
  const { t } = useTranslation(["join", "common"]);
  const { width, height } = useWindowDimensions();
  const {
    status,
    refusal,
    isSignedOut,
    publicInvite,
    invite,
    organizer,
    memberLimit,
    closedOn,
    neverOpened,
    loadFailure,
    retryingLoad,
    isJoining,
    onJoin,
    onUnblockAndJoin,
    isAuthLoading,
    isPaperSlow,
    isCreating,
    isSigningIn,
    onCreateAccount,
    onSignIn,
    onRetry,
    onBack,
    onBackToEvents,
    onScanAnother,
  } = useJoinInviteScreen();

  const isViewerInvite = invite?.admits === "viewer";
  const refused = refusal ? refusalCopy(t, refusal, { organizer, memberLimit, closedOn, neverOpened }) : null;
  const named = invite ?? publicInvite;
  const stampBy = organizer ? t("open.stampBy", { organizer }) : undefined;
  // The stamp says who invites them. A name too long for it is on the paper instead.
  const longName = !refused && organizer && stampBy && !fitsUnderStamp(stampBy) ? organizer : undefined;
  // An invite that doesn't open, or leads to a suspended event, has no name to print.
  const refusedEdge = refusal === "NOT_VALID" || !named ? t("refused.edgeUnnamed") : named.title;

  const dark = status === "loading" || status === "failed";
  const [afterDark, setAfterDark] = useState(dark);
  if (dark && !afterDark) setAfterDark(true);

  // The paper stays as it was while it waits, so a screen reader has to be told.
  const waitingFor = isPaperSlow ? t("invite.labelLoading") : null;
  useEffect(() => {
    if (!waitingFor) return;
    // On iOS after what is being read, such as the page that just opened.
    if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibilityWithOptions(waitingFor, { queue: true });
    else AccessibilityInfo.announceForAccessibility(waitingFor);
  }, [waitingFor]);

  if (status === "signedOut") {
    return (
      <InvitePaper afterDark={afterDark}>
        <TopBar
          tone="paper"
          left={
            isPaperSlow ? (
              <BackButton accessibilityLabel={t("open.back")} onPress={onBack} tone="paper" />
            ) : (
              <Wordmark tone="paper" />
            )
          }
        />
        <InviteBody>
          {publicInvite ? (
            <EventInvite
              {...publicInvite}
              leadName
              accessibilityLabel={t("invite.label", { title: publicInvite.title })}
            />
          ) : (
            <EventInvite
              title=""
              sealed
              // Written across the flap and circled, as you'd sign an envelope shut.
              stamp={
                <Circled tone="stamp" margin={{ x: 17, y: 21 }} strokeWidth={4} seed={SEAL_SEED}>
                  <PencilNote tone="seal" allowFontScaling={false} className="-rotate-5">
                    {t("sealed.seal")}
                  </PencilNote>
                </Circled>
              }
              accessibilityLabel={t("sealed.label")}
            />
          )}
          <View className="px-5 pb-4">
            {publicInvite ? null : (
              <Display variant="slip" tone="paper" dim={t("sealed.dim")}>
                {t("sealed.title")}
              </Display>
            )}
            <Text className="mt-2 font-sans text-body text-paper-ink">{t("sealed.what")}</Text>
            <Text className="mt-2 font-sans text-body text-paper-ink-2">{t("sealed.body")}</Text>
          </View>
        </InviteBody>
        <View className="gap-2.5 px-5 pb-footer">
          <Button
            tone="paper"
            title={t("sealed.createAccount")}
            forward
            onPress={onCreateAccount}
            isLoading={isCreating}
            disabled={isAuthLoading || !isSignedOut}
          />
          <Button
            tone="paper"
            title={t("sealed.signIn")}
            variant="secondary"
            onPress={onSignIn}
            isLoading={isSigningIn}
            disabled={isAuthLoading || !isSignedOut}
          />
        </View>
      </InvitePaper>
    );
  }

  if (status === "loading") {
    return (
      <ScreenState
        state="loading"
        label={t("invite.labelLoading")}
        spinnerAfterMs={SLOW_AFTER_MS}
        onBack={onBack}
        backLabel={t("open.back")}
      />
    );
  }

  if (status === "failed" && loadFailure) {
    return (
      <ScreenState
        state="error"
        title={t("open.loadFailed")}
        message={loadFailure.message}
        offline={loadFailure.offline}
        onRetry={onRetry}
        retrying={retryingLoad}
        onBack={onBack}
        backLabel={t("open.back")}
      />
    );
  }

  return (
    <InvitePaper afterDark={afterDark}>
      <TopBar
        tone="paper"
        title={refused ? refusedEdge : undefined}
        left={<BackButton accessibilityLabel={t("open.back")} onPress={onBack} tone="paper" />}
      />

      <InviteBody>
        <EventInvite
          dimmed={!!refused}
          title={named?.title ?? ""}
          leadName={!refused}
          from={publicInvite?.from ?? longName}
          startsAt={named?.startsAt}
          pickUpBy={publicInvite || neverOpened ? undefined : (invite?.pickUpBy ?? "")}
          stampAt={refused ? "middle" : "corner"}
          stamp={
            refused ? (
              <Stamp title={refused.stamp} tone="pencil" size={refusalStampSize(width, height)} />
            ) : (
              <Stamp title={t("open.stamp")} subtitle={stampBy} />
            )
          }
          accessibilityLabel={named ? t("invite.label", { title: named.title }) : refusedEdge}
        />

        {refused ? (
          <View className="px-5 pb-4">
            <Text className="font-display text-title-sheet text-paper-ink">{refused.message}</Text>
          </View>
        ) : null}
      </InviteBody>

      <View className="gap-2.5 px-5 pb-footer">
        {refusal === "ORGANIZER_BLOCKED_BY_CALLER" ? (
          <>
            <Button
              tone="paper"
              title={t("refused.blocked.unblock")}
              forward
              onPress={onUnblockAndJoin}
              isLoading={isJoining}
            />
            <Button
              tone="paper"
              title={t("common:actions.notNow")}
              variant="ghost"
              onPress={onBackToEvents}
              disabled={isJoining}
            />
          </>
        ) : refusal && isSignedOut ? (
          // Signed out, there are no events to go back to, and scanning needs an account.
          <Button tone="paper" title={t("open.back")} variant="secondary" onPress={onBack} />
        ) : refusal === "NOT_VALID" ? (
          <Button tone="paper" title={t("refused.scanAnother")} variant="secondary" forward onPress={onScanAnother} />
        ) : refusal ? (
          <Button tone="paper" title={t("open.backToEvents")} variant="secondary" onPress={onBackToEvents} />
        ) : (
          <>
            <Button
              tone="paper"
              title={isViewerInvite ? t("open.joinViewer") : t("open.joinParticipant")}
              forward
              onPress={onJoin}
              isLoading={isJoining}
            />
          </>
        )}
      </View>
    </InvitePaper>
  );
};

export default JoinInviteScreen;
