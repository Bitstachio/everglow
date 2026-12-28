import type { ComponentProps } from "react";
import { useTranslation } from "react-i18next";
import { BottomSheet } from "@/components/ui/bottom-sheet/bottom-sheet";
import { Button } from "@/components/ui/button";
import { DialogCard } from "@/components/ui/dialog-card";
import type { EventSheet, MemberRole } from "../lib/event-page";
import { formatEventDay } from "../lib/event-clock";
import { closedOn, hasEnded, saysPhotosAreRemoved } from "../lib/invite-status";
import type { EventResponseDto } from "../types";
import { formatEventStorage, formatStorageBytes } from "../utils";
import { DeleteEventDialog } from "./delete-event-dialog";
import { EventMenu } from "./event-menu";
import { LeaveEventDialog } from "./leave-event-dialog";
import { NeedOrganizerDialog } from "./need-organizer-dialog";

type EventDialogProps = {
  sheet: EventSheet | null;
  event: EventResponseDto;
  role: MemberRole;
  /** An organizer to ask, when there is one to name. */
  organizer: string | null;
  menu: Omit<ComponentProps<typeof EventMenu>, "role" | "canOpenSettings" | "canCut" | "onOpenPeopleList">;
  leave: Omit<ComponentProps<typeof LeaveEventDialog>, "rollTitle" | "onStay">;
  deleteEvent: Omit<ComponentProps<typeof DeleteEventDialog>, "onKeep">;
  /** The picked photos that fit, and how many were wanted. */
  room: { fits: unknown[]; wanted: number; leftBytes: number } | null;
  /** Photos the event closed on: how many, since when, and how many had landed. */
  closedSending: { count: number; at: string; landed: number } | null;
  onOpenPeople: () => void;
  onSelectToFreeUp: () => void;
  onSendWhatFits: () => void;
  onPickAgain: () => void;
  onDismissClosed: () => void;
  onClose: () => void;
  onClosed: () => void;
};

/**
 * The event's menu and every question asked over its page. One sheet whose
 * content changes, so one never opens from another: iOS drops a modal
 * presented while another is closing.
 */
export const EventDialog = ({
  sheet,
  event,
  role,
  organizer,
  menu,
  leave,
  deleteEvent,
  room,
  closedSending,
  onOpenPeople,
  onSelectToFreeUp,
  onSendWhatFits,
  onPickAgain,
  onDismissClosed,
  onClose,
  onClosed,
}: EventDialogProps) => {
  const { t } = useTranslation(["event", "common"]);
  const ended = hasEnded(event);
  const dismissible = !((sheet === "leave" && leave.isLeaving) || (sheet === "deleteEvent" && deleteEvent.isDeleting));
  const accessibilityLabel =
    sheet === "closedSending"
      ? t("closedSending.title", { count: closedSending?.count ?? 0 })
      : sheet === "deleteEvent"
        ? t("settings.deleteEvent.title")
        : sheet === "leave"
          ? t("leave.title", { title: event.title })
          : sheet === "needOrganizer"
            ? t("leave.needOrganizer.title")
            : sheet === "freeUpSpace"
              ? t("freeUp.title")
              : sheet === "fullNotice"
                ? t("fullNotice.title")
                : sheet === "onHoldNotice"
                  ? t("onHoldNotice.title")
                  : sheet === "room" && room
                    ? room.fits.length > 0
                      ? t("room.title", { fits: room.fits.length, wanted: room.wanted })
                      : t("room.noneTitle", { count: room.wanted })
                    : t("menuSheet.a11y");

  const sheetProps = {
    testID: "event-dialog",
    visible: sheet !== null,
    onClose: onClose,
    onClosed: onClosed,
    dismissible,
    accessibilityLabel,
  };

  if (sheet === "menu") {
    return (
      <BottomSheet key="event-dialog" {...sheetProps} kind="action">
        <EventMenu
          {...menu}
          role={role}
          canOpenSettings={role === "organizer" && event.status !== "SUSPENDED"}
          canCut={role === "organizer" && event.galleryState !== "CLOSED" && !ended}
          onOpenPeopleList={onOpenPeople}
        />
      </BottomSheet>
    );
  }

  return (
    <BottomSheet key="event-dialog" {...sheetProps} kind="confirm">
      {sheet === "closedSending" && closedSending ? (
        <DialogCard
          edge={
            ended
              ? t("closedSending.edgeEnded")
              : t("closedSending.edge", {
                  when: formatEventDay(event, event.galleryState === "CLOSED" ? closedOn(event) : closedSending.at),
                })
          }
          title={t("closedSending.title", { count: closedSending.count })}
          body={[
            closedSending.landed > 0
              ? t(ended ? "closedSending.bodyEnded" : "closedSending.body", { count: closedSending.count })
              : t(ended ? "closedSending.bodyNoneEnded" : "closedSending.bodyNone", { count: closedSending.count }),
            // One that was ended still has its photos, and its page says until when.
            !ended && saysPhotosAreRemoved(event) ? t("closed.photosRemoved") : null,
          ]
            .filter(Boolean)
            .join(" ")}
          actions={<Button title={t("closedSending.ok")} onPress={onDismissClosed} />}
        />
      ) : null}

      {sheet === "deleteEvent" ? <DeleteEventDialog {...deleteEvent} onKeep={onClose} /> : null}

      {sheet === "leave" ? <LeaveEventDialog {...leave} rollTitle={event.title} onStay={onClose} /> : null}

      {sheet === "needOrganizer" ? <NeedOrganizerDialog onOpenPeople={onOpenPeople} onStay={onClose} /> : null}

      {sheet === "freeUpSpace" ? (
        // Only deleting photos frees up space, so the slip says so and leads straight to picking them.
        <DialogCard
          edge={formatEventStorage(event)}
          title={t("freeUp.title")}
          body={t("freeUp.body")}
          actions={
            <>
              <Button title={t("gallery.selectPhotos")} onPress={onSelectToFreeUp} />
              <Button title={t("common:actions.notNow")} variant="secondary" onPress={onClose} />
            </>
          }
        />
      ) : null}

      {sheet === "fullNotice" ? (
        // Only an organizer can free up space, so a participant learns who to ask.
        <DialogCard
          edge={formatEventStorage(event)}
          title={t("fullNotice.title")}
          body={organizer ? t("fullNotice.body", { organizer }) : t("fullNotice.bodyNoOrganizer")}
          actions={<Button title={t("fullNotice.ok")} onPress={onClose} />}
        />
      ) : null}

      {sheet === "onHoldNotice" ? (
        <DialogCard
          title={t("onHoldNotice.title")}
          body={t("onHoldNotice.body")}
          actions={<Button title={t("onHoldNotice.ok")} onPress={onClose} />}
        />
      ) : null}

      {sheet === "room" && room ? (
        <DialogCard
          edge={formatEventStorage(event)}
          title={
            room.fits.length > 0
              ? t("room.title", { fits: room.fits.length, wanted: room.wanted })
              : t("room.noneTitle", { count: room.wanted })
          }
          body={roomBody(t, room.fits.length, formatStorageBytes(room.leftBytes), role, organizer)}
          actions={
            <>
              {room.fits.length > 0 ? (
                <Button title={t("room.send", { count: room.fits.length })} forward onPress={onSendWhatFits} />
              ) : null}
              <Button
                title={t("room.pickAgain")}
                variant={room.fits.length > 0 ? "secondary" : "primary"}
                onPress={onPickAgain}
              />
            </>
          }
        />
      ) : null}
    </BottomSheet>
  );
};

/** Who can make room depends on who's asking. */
const roomBody = (
  t: ReturnType<typeof useTranslation<"event">>["t"],
  fits: number,
  left: string,
  role: string,
  organizer: string | null,
) => {
  const none = fits === 0;
  if (role === "organizer")
    return none ? t("room.noneBodyOrganizer", { left }) : t("room.bodyOrganizer", { left, count: fits });
  if (organizer)
    return none
      ? t("room.noneBodyParticipant", { left, organizer })
      : t("room.bodyParticipant", { left, count: fits, organizer });
  return none
    ? t("room.noneBodyParticipantNoOrganizer", { left })
    : t("room.bodyParticipantNoOrganizer", { left, count: fits });
};
