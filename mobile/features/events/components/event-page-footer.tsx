import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { formatEventDay } from "../lib/event-clock";
import { pickFirstShotNote, type MemberRole, type EventStage } from "../lib/event-page";
import { hasEnded } from "../lib/invite-status";
import type { EventResponseDto } from "../types";
import { EventFooter, type EventFooterProps, type FooterAction } from "./event-footer";

type EventPageFooterProps = {
  event: EventResponseDto;
  role: MemberRole;
  stage: EventStage;
  isFull: boolean;
  /** The picked photos are being copied into the app. */
  preparing: boolean;
  /** There are photos to save. */
  canSave: boolean;
  /** A save or share is under way. */
  busy: boolean;
  progress: { kind: "save" | "share"; done: number; total: number } | null;
  /** Over the actions: a save under way, or what it didn't save. */
  status: ReactNode;
  bottomInset: number;
  onSaveAll: () => void;
  onAddPhotos: () => void;
  onOpenInvite: () => void;
  onCut: () => void;
  onFreeUpSpace: () => void;
  onShowFull: () => void;
  onShowOnHold: () => void;
};

/** What the foot of the event's page offers, by the event's stage and the caller's role. */
export const EventPageFooter = ({
  event,
  role,
  stage,
  isFull,
  preparing,
  canSave,
  busy,
  progress,
  status,
  bottomInset,
  onSaveAll,
  onAddPhotos,
  onOpenInvite,
  onCut,
  onFreeUpSpace,
  onShowFull,
  onShowOnHold,
}: EventPageFooterProps) => {
  const { t } = useTranslation("event");

  const save: FooterAction = {
    title:
      progress?.kind === "save"
        ? t("footer.saving", { done: progress.done, total: progress.total })
        : t("footer.saveAll"),
    accessibilityLabel: t("footer.saveAllLabel"),
    onPress: onSaveAll,
    disabled: !canSave || busy,
  };
  const invite: FooterAction = {
    title: t("footer.invite"),
    accessibilityLabel: t("footer.inviteLabel"),
    onPress: onOpenInvite,
    forward: true,
  };

  const firstShotNotes = t("footer.firstShotNotes", { returnObjects: true });
  const firstShotNote =
    stage === "empty" && !preparing && !hasEnded(event) && Array.isArray(firstShotNotes)
      ? pickFirstShotNote(firstShotNotes as string[], event.id)
      : undefined;

  const actions: EventFooterProps = (() => {
    // People lives on the band for every role. Organizers get Invite on the right.
    const organizerRight = role === "organizer" ? invite : undefined;
    switch (stage) {
      case "upcoming":
        // Viewers never add photos, so there is nothing to lock. People is on the band.
        if (role === "viewer") return { kind: "none" };
        return {
          kind: "locked",
          // The band already says when it opens; keep the date only for a11y.
          accessibilityLabel: t("footer.lockedLabel", { when: formatEventDay(event, event.date) }),
          right: organizerRight,
        };
      case "underReview":
        // Nobody adds photos while Everglow reviews: the shutter says "On hold", and pressing it says why.
        return {
          kind: "stopped",
          word: t("footer.onHold"),
          accessibilityLabel: t("footer.onHoldLabel"),
          onPress: onShowOnHold,
          save,
        };
      case "suspended":
        return role === "organizer" && event.galleryState !== "CLOSED"
          ? {
              kind: "text",
              action: { title: t("footer.cut"), accessibilityLabel: t("footer.cutLabel"), onPress: onCut },
            }
          : { kind: "none" };
      default:
        // Nobody adds photos or joins once it was ended: what is left is saving them.
        if (role === "viewer" || hasEnded(event)) return { kind: "viewer", save };
        // At the limit the shutter says "No space". Pressing it offers organizers a way to free up space, and tells
        // everyone else who to ask. The rest of the footer stays as on any open event.
        if (isFull) {
          return {
            kind: "stopped",
            word: t("footer.full"),
            accessibilityLabel: role === "organizer" ? t("footer.fullOrganizerLabel") : t("footer.fullLabel"),
            onPress: role === "organizer" ? onFreeUpSpace : onShowFull,
            save,
            right: organizerRight,
          };
        }
        return {
          kind: "shutter",
          addPhotosLabel: preparing ? t("footer.preparing") : t("footer.addPhotos"),
          progress: preparing ? t("footer.preparing") : undefined,
          busy: preparing,
          onAddPhotos: onAddPhotos,
          save,
          right: organizerRight,
          circled: stage === "empty" && !preparing,
          note: firstShotNote,
        };
    }
  })();

  return <EventFooter {...actions} bottomInset={bottomInset} status={status} />;
};
