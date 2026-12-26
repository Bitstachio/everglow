import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { BottomSheet } from "@/components/ui/bottom-sheet/bottom-sheet";
import { Button } from "@/components/ui/button";
import { DialogCard } from "@/components/ui/dialog-card";
import { requestNotificationPermission } from "../lib/notification-permission";
import { mayOfferNotes, rememberAsked, rememberNotNow } from "../lib/notes-offer";
import { readPushPermission } from "../lib/push";

type NotesAskProps = {
  /** The person just joined this roll from an invite. */
  justJoined: boolean;
  /** The arrival note ("You're on the roll · 25th"), printed on the slip's edge. */
  edge?: string | null;
  /** Another sheet or modal is already open, so wait until it closes. */
  suppressed?: boolean;
  /** The slip opened or closed, so the roll can hide its own arrival note meanwhile. */
  onVisibleChange?: (visible: boolean) => void;
};

/**
 * 06.6: asks about notes when someone joins a roll. Never at launch, and only
 * while the system has not asked yet; once it has, the person decides in
 * Settings. After "Not now", a join 30 days later offers it again: until the
 * app has asked, iOS has no Notifications row in Settings to turn it on with.
 */
export const NotesAsk = ({ justJoined, edge, suppressed = false, onVisibleChange }: NotesAskProps) => {
  const { t } = useTranslation(["join", "common"]);
  const [visible, setVisible] = useState(false);
  // Kept from the moment it opens: the roll's arrival note goes after a few seconds, the slip stays.
  const [edgeLabel, setEdgeLabel] = useState<string | undefined>();
  // System permission UI opens only after this sheet has fully dismissed.
  const askAfterClose = useRef(false);

  const shown = visible && !suppressed;
  const wasShown = useRef(false);
  const reportVisible = useEffectEvent((next: boolean) => onVisibleChange?.(next));
  useEffect(() => {
    if (wasShown.current === shown) return;
    wasShown.current = shown;
    reportVisible(shown);
  }, [shown]);

  const open = useEffectEvent(() => {
    setEdgeLabel(edge ?? undefined);
    setVisible(true);
  });

  useEffect(() => {
    if (!justJoined || !mayOfferNotes()) return;
    let cancelled = false;
    readPushPermission()
      .then((permission) => {
        if (!cancelled && permission === "undetermined") open();
      })
      .catch(() => {
        // Can't tell: don't ask.
      });
    return () => {
      cancelled = true;
    };
  }, [justJoined]);

  const notNow = () => {
    if (askAfterClose.current) return;
    rememberNotNow();
    setVisible(false);
  };

  const turnOn = () => {
    if (askAfterClose.current) return;
    askAfterClose.current = true;
    setVisible(false);
  };

  const onClosed = () => {
    if (!askAfterClose.current) return;
    askAfterClose.current = false;
    void (async () => {
      try {
        // Allowed: this phone registers on its own (use-push-registration).
        await requestNotificationPermission();
        rememberAsked();
      } catch {
        // The system couldn't ask: the next join may.
      }
    })();
  };

  return (
    <BottomSheet
      testID="notes-ask"
      visible={shown}
      onClose={notNow}
      onClosed={onClosed}
      kind="confirm"
      accessibilityLabel={t("notes.title")}
    >
      <DialogCard edge={edgeLabel} title={t("notes.title")} body={t("notes.body")}>
        <Button title={t("notes.turnOn")} onPress={turnOn} />
        <Button title={t("common:actions.notNow")} variant="ghost" onPress={notNow} />
      </DialogCard>
    </BottomSheet>
  );
};
