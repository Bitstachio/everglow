import { useEffect, useEffectEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { BottomSheet } from "@/components/ui/bottom-sheet/bottom-sheet";
import { Button } from "@/components/ui/button";
import { DialogCard } from "@/components/ui/dialog-card";
import { requestNotificationPermission } from "../lib/notification-permission";
import { mayOfferNotes, rememberAsked, rememberNotNow } from "../lib/notes-offer";
import { readPushPermission } from "../lib/push";

/** Each has its own words (`join:notes`): a host hears about reports, a guest about photos. */
type NotesMoment = "joined" | "created";

type NotesAskProps = {
  /** What the person just did: joined an event from an invite, or created one. Null: nothing to ask about. */
  after: NotesMoment | null;
  /** The arrival note ("You’re in the event"), printed on the slip's edge. */
  edge?: string | null;
  /** The slip opened or closed, so the roll can hide its own arrival note meanwhile. */
  onVisibleChange?: (visible: boolean) => void;
};

/**
 * 06.6: asks about notes when someone joins an event or creates one. Never at
 * launch, and only while the system has not asked yet; once it has, the person
 * decides in Settings. After "Not now", the next event 30 days later offers it
 * again: until the app has asked, iOS has no Notifications row in Settings to
 * turn it on with.
 */
export const NotesAsk = ({ after, edge, onVisibleChange }: NotesAskProps) => {
  const { t } = useTranslation(["join", "common"]);
  const [visible, setVisible] = useState(false);
  const [isAsking, setIsAsking] = useState(false);
  // Kept from the moment it opens: the roll's arrival note goes after a few seconds, the slip stays.
  const [edgeLabel, setEdgeLabel] = useState<string | undefined>();
  const [moment, setMoment] = useState<NotesMoment>("joined");

  const show = (next: boolean) => {
    setVisible(next);
    onVisibleChange?.(next);
  };
  const open = useEffectEvent((next: NotesMoment) => {
    setMoment(next);
    setEdgeLabel(edge ?? undefined);
    show(true);
  });

  useEffect(() => {
    if (!after || !mayOfferNotes()) return;
    let cancelled = false;
    readPushPermission()
      .then((permission) => {
        if (!cancelled && permission === "undetermined") open(after);
      })
      .catch(() => {
        // Can't tell: don't ask.
      });
    return () => {
      cancelled = true;
    };
  }, [after]);

  const notNow = () => {
    rememberNotNow();
    show(false);
  };

  const turnOn = async () => {
    setIsAsking(true);
    try {
      // Allowed: this phone registers on its own (use-push-registration).
      await requestNotificationPermission();
      rememberAsked();
    } catch {
      // The system couldn't ask: the next event may.
    } finally {
      setIsAsking(false);
      show(false);
    }
  };

  return (
    <BottomSheet
      testID="notes-ask"
      visible={visible}
      onClose={notNow}
      kind="confirm"
      accessibilityLabel={t(`notes.${moment}.title`)}
      dismissible={!isAsking}
    >
      <DialogCard
        edge={edgeLabel}
        title={t(`notes.${moment}.title`)}
        body={t(`notes.${moment}.body`)}
        actions={
          <>
            <Button title={t("notes.turnOn")} onPress={() => void turnOn()} isLoading={isAsking} />
            <Button title={t("common:actions.notNow")} variant="ghost" onPress={notNow} disabled={isAsking} />
          </>
        }
      />
    </BottomSheet>
  );
};
