import { useEventGallery } from "./use-event-gallery";
import { useGalleryQuery, type SignedPhoto } from "../api/gallery";
import { uploadingPhotos, summarizeQueue } from "../lib/upload-queue-view";
import { useAuth } from "@/context/auth-context";
import { getErrorMessage, isApiError } from "@/lib/api/errors";
import * as ImagePicker from "expo-image-picker";
import { File } from "expo-file-system";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert } from "react-native";
import { useLeaveEventMutation, useRefreshEventAfterUpload, useRemoveEventParticipantMutation } from "../api/mutations";
import type { EventPhotoFile } from "../api/upload-event-photos";
import { useDeleteEvent } from "./use-delete-event";
import { useEventParticipantsQuery, useEventQuery } from "../api/queries";
import { retainUploadFiles, releaseUploadFile } from "../lib/upload-queue-storage";
import {
  roomShortfall,
  toUploadItems,
  queuePendingBytes,
  type PickedFile,
  type RoomShortfall,
} from "../lib/picked-photos";
import { closedOn } from "../lib/invite-status";
import { asksAboutPhotos, leaveMenuState } from "../lib/leave-event";
import { handOverLeftEvent } from "../lib/left-event";
import {
  clampGalleryUploadedRange,
  DEFAULT_GALLERY_FILTERS,
  hasActiveGalleryFilters,
  selectEveryoneAddedBy,
  toggleAddedByPerson,
  type GalleryFilters,
} from "../lib/gallery-filters";
import { hasOpened, isEventLastDay, memberRole, eventStage, galleryPhotos, shouldShowOpened } from "../lib/event-page";
import { hasClosed, eventPhotoCount, toEventPhotos } from "../lib/events";
import { readLastVisit, writeLastVisit } from "../lib/event-visits";
import {
  addToQueue,
  dismissClosed,
  fitsOfflineQueue,
  getQueue,
  isQueueOnline,
  localFileFor,
  reconcileQueuePhotos,
  ownsUploadQueues,
  releaseLocalFile,
  useUploadQueue,
  useQueueOnline,
  type UploadItem,
} from "../lib/upload-queue";
import type { EventParticipantResponseDto, EventResponseDto, MemberPhotos, PhotoResponseDto } from "../types";
import { eventStorageLeftBytes } from "../utils";
import { useArrivalNote } from "./use-arrival-note";
import { useBlockMutation } from "@/features/moderation/api/mutations";
import { useEventOpenReportsQuery } from "@/features/moderation/api/queries";
import { groupOpenReports, toCheckCount } from "@/features/moderation/lib/report-groups";
import { useUnblockMutation } from "@/features/profile/api/mutations";

/** What the roll's page shows, read from its three queries. */
type EventOnScreen = {
  event: EventResponseDto;
  photos: PhotoResponseDto[];
  participants: EventParticipantResponseDto[];
};

// 08.1: event photos upload as picked: no crop step and no re-encode, so group
// shots and portraits keep their original aspect ratio. Only avatars and covers
// crop. A selectionLimit of 0 allows as many as the platform's picker does; the
// queue sends them 20 at a time, and the room check bounds a selection.
const PICKER_OPTIONS: ImagePicker.ImagePickerOptions = {
  mediaTypes: ["images"],
  quality: 1,
  allowsMultipleSelection: true,
  selectionLimit: 0,
};

type PhotoContentType = EventPhotoFile["contentType"];

const MIME_TYPES_BY_EXTENSION: Record<string, PhotoContentType> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heif",
};

const PHOTO_CONTENT_TYPES = new Set<string>(Object.values(MIME_TYPES_BY_EXTENSION));

const isPhotoContentType = (value: string): value is PhotoContentType => PHOTO_CONTENT_TYPES.has(value);

/**
 * The picker's own mimeType when it reports one. Otherwise the file extension,
 * case-insensitively: iOS names camera-roll files `IMG_0001.HEIC`. Anything the
 * API does not list is sent as JPEG.
 */
const photoContentType = (asset: ImagePicker.ImagePickerAsset): PhotoContentType => {
  const extension = asset.uri.split(".").pop()?.toLowerCase() ?? "";
  const reported = asset.mimeType?.toLowerCase() ?? MIME_TYPES_BY_EXTENSION[extension];
  return reported && isPhotoContentType(reported) ? reported : "image/jpeg";
};

/**
 * The file's length on disk, which is what gets uploaded. The picker's
 * fileSize is the fallback; the upload checks the real bytes against it again.
 */
const photoSizeBytes = (asset: ImagePicker.ImagePickerAsset): number => {
  try {
    const size = new File(asset.uri).size;
    if (size > 0) return size;
  } catch {
    // Not a file:// URI the file system can stat.
  }
  return asset.fileSize ?? 0;
};

/** What the sheet over the roll shows: the menu, people, or a slip. */
export type EventSheet =
  | "menu"
  | "people"
  | "person"
  | "block"
  | "leave"
  | "needOrganizer"
  | "remove"
  | "room"
  | "freeUpSpace"
  | "closedSending"
  | "deleteEvent";

/** Who is about to be blocked (10.11), and whether the slip is over the roll or the viewer. */
type BlockTarget = { userId: string; name: string; over: "roll" | "viewer" };

/** How a report hands back to the roll: `reported` once sent (10.4), `resume` to reopen the frame it left. */
const REPORTED = ["frame", "person", "roll"] as const;
const REPORTED_COPY_KEY = { frame: "photo", person: "person", roll: "event" } as const;
type ReportReturn = { reported?: (typeof REPORTED)[number]; resume?: string };

/** 08.6: picked photos that don't all fit, waiting on Send or Pick again. */
type RoomCheck = RoomShortfall & { items: UploadItem[]; leftBytes: number };

/** How long a result stays in the footer. */
const NOTICE_MS = 4000;

/** How recently a roll closed for it to say "Closed just now". */
const JUST_NOW_MS = 60 * 1000;

/** 07.1–07.11: the roll, through its whole life, for each role. */
export const useEventDetailScreen = () => {
  const { t } = useTranslation(["event", "report"]);
  const router = useRouter();
  const { id, arrival, reported, resume } = useLocalSearchParams<{ id: string; arrival?: string } & ReportReturn>();
  const eventId = Array.isArray(id) ? id[0] : id;
  const { user } = useAuth();
  // The roll as it was when Leave was confirmed. Leaving evicts its caches
  // before the screen is replaced, so it keeps showing this until then
  // instead of falling back to the loading spinner.
  const [leftEvent, setLeftEvent] = useState<EventOnScreen | null>(null);
  const leavingEventPreview = leftEvent !== null;

  const eventQuery = useEventQuery(eventId, !leavingEventPreview);
  const event = leftEvent?.event ?? eventQuery.data ?? null;
  // A suspended roll's photos are hidden, and upcoming or closed rolls have none.
  const hasPhotos = event !== null && event.status !== "SUSPENDED" && event.galleryState === "OPEN";
  // Gallery Filter: draft in the sheet, applied on the contact sheet. Empty = everyone.
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [appliedFilters, setAppliedFilters] = useState<GalleryFilters>(DEFAULT_GALLERY_FILTERS);
  const [draftFilters, setDraftFilters] = useState<GalleryFilters>(DEFAULT_GALLERY_FILTERS);
  const filterAddedByIds = appliedFilters.addedByIds;
  const filtersActive = hasActiveGalleryFilters(appliedFilters);
  const photosQuery = useGalleryQuery(eventId ?? "", hasPhotos && !leavingEventPreview, appliedFilters);
  const participantsQuery = useEventParticipantsQuery(eventId, !leavingEventPreview);

  const leaveEventMutation = useLeaveEventMutation();
  const removeParticipantMutation = useRemoveEventParticipantMutation(eventId ?? "");
  const refreshEvent = useRefreshEventAfterUpload();
  const queue = useUploadQueue(eventId);
  const queueOnline = useQueueOnline();
  // After joining, or opening an invite you're already on (06.6, 06.7).
  const arrivalNote = useArrivalNote();
  // 06.6 asks about notes after a join, with the arrival note on its edge instead of under it.
  const [notesAskOpen, setNotesAskOpen] = useState(false);

  // When this device last looked, read once: the ticks stay for this visit.
  const [lastVisit] = useState(() => (eventId && user ? readLastVisit(user.id, eventId) : null));
  const [openedDismissed, setOpenedDismissed] = useState(false);
  const [now, setNow] = useState(() => new Date());

  // From the moment the picker closes until its photos are in the queue: iOS
  // copies every selected photo into the app first, which takes a while.
  const [preparing, setPreparing] = useState(false);
  const [roomCheck, setRoomCheck] = useState<RoomCheck | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // One sheet over the roll whose content changes, so one modal never opens
  // from another: iOS drops a modal presented while another is closing.
  const [sheet, setSheet] = useState<EventSheet | null>(null);
  const [leavePhotos, setLeavePhotos] = useState<MemberPhotos>("KEEP");
  const [leaveError, setLeaveError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<EventParticipantResponseDto | null>(null);
  const [person, setPerson] = useState<EventParticipantResponseDto | null>(null);
  const [blockTarget, setBlockTarget] = useState<BlockTarget | null>(null);
  const [blockError, setBlockError] = useState<string | null>(null);
  const blockMutation = useBlockMutation();
  const unblockMutation = useUnblockMutation();
  // What waits for the sheet to be fully gone: the library picker can't open over it.
  const afterSheetCloses = useRef<(() => void) | null>(null);
  const closeSheet = () => setSheet(null);
  // A closed roll's organizer deletes it from the menu, through the same slip as in its settings.
  const deleteEvent = useDeleteEvent(eventQuery.data ?? null, {
    onDeleted: () => {
      afterSheetCloses.current = deleteEvent.leaveIfDeleted;
      closeSheet();
    },
  });
  const isEventDeleted = deleteEvent.isDeleted;

  // Access taken away (403) or the roll gone (404): its frames go too.
  const photosRevoked = isApiError(photosQuery.error) && [403, 404].includes(photosQuery.error.status ?? 0);
  const pages = hasPhotos && !photosRevoked ? (photosQuery.data?.pages ?? []) : [];
  // Each frame once, with when its page's links were signed. Pages can shift
  // as frames are added, so the same frame can be listed twice.
  const listed = new Map<string, SignedPhoto>(
    pages.flatMap((page) => page.items.map((photo) => [photo.id, { photo, signedAt: page.signedAt }] as const)),
  );
  const photos = leftEvent?.photos ?? [...listed.values()].map((item) => item.photo);
  useEffect(() => {
    // A filtered page is not the full gallery: do not mark queue items uploaded from it.
    if (eventId && hasPhotos && !filtersActive && photosQuery.data)
      reconcileQueuePhotos(
        eventId,
        photosQuery.data.pages.flatMap((page) => page.items),
      );
  }, [eventId, hasPhotos, filtersActive, photosQuery.data]);
  const participants = leftEvent?.participants ?? participantsQuery.data ?? [];
  const role = event ? memberRole(event, participants, user?.id) : "viewer";
  const frames = galleryPhotos(photos, participants, user?.id, lastVisit, t("photo.you"));
  // Developing frames are always the caller's; hide them when filtering them out.
  const uploading =
    hasPhotos && (filterAddedByIds.length === 0 || (!!user?.id && filterAddedByIds.includes(user.id)))
      ? uploadingPhotos(queue.items, photos, frames.length)
      : [];
  // Stage follows the whole gallery, not the filtered page (an empty filter is not an empty event).
  const stageFrameCount = eventPhotoCount(photos.length, event?.photoCount) + uploading.length;
  const stage = event ? eventStage(event, stageFrameCount) : "open";
  const leftBytes = event ? eventStorageLeftBytes(event) : null;
  const isFull = leftBytes !== null && leftBytes <= 0 && (stage === "open" || stage === "empty");

  const isLoading =
    !leavingEventPreview &&
    (eventQuery.isLoading || participantsQuery.isLoading || (hasPhotos && photosQuery.isLoading));
  const refreshing = eventQuery.isRefetching || photosQuery.isRefetching || participantsQuery.isRefetching;

  useEffect(() => {
    if (eventId && user?.id) writeLastVisit(user.id, eventId);
  }, [eventId, user?.id]);

  // The time left counts down while the roll is on screen.
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60 * 1000);
    return () => clearInterval(timer);
  }, []);

  // A roll that opens or closes while it's on screen is fetched again, so it moves on to its next stage.
  const turned = event !== null && (hasOpened(event, now) || hasClosed(event, now));
  const refetchEvent = eventQuery.refetch;
  useEffect(() => {
    if (turned) void refetchEvent({ cancelRefetch: false });
  }, [turned, refetchEvent]);

  useEffect(
    () => () => {
      if (noticeTimer.current) clearTimeout(noticeTimer.current);
    },
    [],
  );

  useEffect(() => {
    if (!eventQuery.isError || isEventDeleted()) return;
    Alert.alert(t("loadFailed"), getErrorMessage(eventQuery.error));
    router.back();
  }, [eventQuery.isError, eventQuery.errorUpdatedAt, eventQuery.error, isEventDeleted, router, t]);

  const showNotice = (message: string) => {
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    setNotice(message);
    noticeTimer.current = setTimeout(() => setNotice(null), NOTICE_MS);
  };

  const onRefresh = () => {
    setNow(new Date());
    void Promise.all([
      eventQuery.refetch(),
      participantsQuery.refetch(),
      ...(hasPhotos ? [photosQuery.refetch()] : []),
    ]);
  };

  const onBack = () => (router.canGoBack() ? router.back() : router.replace("/events"));

  const openUploads = () => {
    if (eventId) router.push(`/events/${eventId}/uploads`);
  };

  /** Puts the photos in the queue and starts them uploading. 08.5 opens the queue to say why some can't go. */
  const sendToQueue = async (items: UploadItem[]) => {
    if (!eventId || !user || items.length === 0) return;
    // Offline the picks wait on the phone; past the limit they're not copied at all.
    if (!isQueueOnline() && !fitsOfflineQueue(items)) {
      showNotice(t("queue.full"));
      return;
    }
    const retained = await retainUploadFiles(user.id, items);
    if (!ownsUploadQueues(user.id)) {
      retained.forEach((item) => releaseUploadFile(user.id, item.uri));
      return;
    }
    addToQueue(eventId, retained, () => refreshEvent(eventId));
    if (items.some((item) => item.status.kind === "rejected" || item.status.kind === "failed")) openUploads();
  };

  const onAddPhotos = async () => {
    if (!eventId) return;

    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        showNotice(t("result.photosAccess"));
        return;
      }

      setPreparing(true);
      const result = await ImagePicker.launchImageLibraryAsync(PICKER_OPTIONS);
      if (result.canceled || !result.assets?.length) return;

      const picked: PickedFile[] = result.assets.map((asset) => ({
        uri: asset.uri,
        contentType: photoContentType(asset),
        sizeBytes: photoSizeBytes(asset),
        fileName: asset.fileName ?? null,
        isVideo: asset.type === "video",
      }));
      const items = toUploadItems(picked, (index) => t("queue.fallbackName", { number: index + 1 }));

      // The queue as it is now that the picker has closed: photos still sending
      // take room the roll's numbers don't show yet.
      const roomLeft =
        leftBytes === null ? null : Math.max(0, leftBytes - queuePendingBytes(getQueue(eventId).items, photos));
      const shortfall = roomShortfall(items, roomLeft);
      if (shortfall && roomLeft !== null) {
        setRoomCheck({ ...shortfall, items, leftBytes: roomLeft });
        setSheet("room");
        return;
      }
      await sendToQueue(items);
    } catch (error) {
      showNotice(getErrorMessage(error, t("result.didntTake")));
    } finally {
      setPreparing(false);
    }
  };

  /** 08.6 "Send 3": the smallest that fit go; the rest are dropped, and anything rejected still says why. */
  const onSendWhatFits = () => {
    if (!roomCheck) return;
    const fits = new Set(roomCheck.fits.map((item) => item.key));
    closeSheet();
    void sendToQueue(roomCheck.items.filter((item) => fits.has(item.key) || item.status.kind === "rejected")).catch(
      (error) => showNotice(getErrorMessage(error, t("result.didntTake"))),
    );
    setRoomCheck(null);
  };

  const onPickAgain = () => {
    closeSheet();
    setRoomCheck(null);
    afterSheetCloses.current = () => void onAddPhotos();
  };

  const onSheetClosed = () => {
    const next = afterSheetCloses.current;
    afterSheetCloses.current = null;
    next?.();
  };

  // Frames you added, as the people list counts them.
  const leaveFrameCount = participants.find((participant) => participant.userId === user?.id)?.photoCount ?? 0;
  const leaveClosed = event?.galleryState === "CLOSED";

  const onConfirmLeave = () => {
    if (!eventId || !event || leavingEventPreview) return;
    const photosChoice = asksAboutPhotos(leaveFrameCount, leaveClosed) ? leavePhotos : "KEEP";
    setLeaveError(null);
    // Stop active readers before membership is revoked and their caches are
    // evicted, and keep the roll on screen until Home replaces it.
    setLeftEvent({ event, photos, participants });
    leaveEventMutation.mutate(
      { eventId, photos: photosChoice },
      {
        onSuccess: () => {
          // Home keeps its card, strip and all, while it goes (13.3).
          handOverLeftEvent({ event, photos: toEventPhotos(photos) });
          closeSheet();
          router.replace("/events");
        },
        onError: (error) => {
          // The slip stays up, with the choice still selected, so a refusal can be read and retried.
          setLeftEvent(null);
          setLeaveError(getErrorMessage(error, t("leave.failed")));
        },
      },
    );
  };

  // Cut the roll is a screen of its own over the roll; it can't open over a closing sheet.
  const onCut = () => {
    if (!eventId) return;
    const openCut = () => router.push({ pathname: "/events/[id]/end-early", params: { id: eventId } });
    if (sheet === null) {
      openCut();
      return;
    }
    closeSheet();
    afterSheetCloses.current = openCut;
  };

  const onConfirmRemove = (photos: MemberPhotos) => {
    if (!removing) return;
    const name = removing.name;
    removeParticipantMutation.mutate(
      { targetUserId: removing.userId, photos },
      {
        onSuccess: () => {
          closeSheet();
          showNotice(t("result.removed", { name }));
        },
        onError: (error) => {
          closeSheet();
          showNotice(getErrorMessage(error));
        },
      },
    );
  };

  // 08.8 takes the sheet once nothing else is on it: one sheet, so iOS never drops it.
  const closedWhileSending = queue.closed && !queue.running ? queue.closed : null;
  const shownSheet: EventSheet | null = sheet ?? (closedWhileSending ? "closedSending" : null);
  const onDismissClosed = () => {
    if (eventId) dismissClosed(eventId);
  };
  const onCloseSheet = () => {
    if (shownSheet === "closedSending") onDismissClosed();
    // A leave or delete on its way can't be dismissed: its result, or why it was refused, shows on the slip.
    else if (
      !(shownSheet === "leave" && leavingEventPreview) &&
      !(shownSheet === "deleteEvent" && deleteEvent.isDeleting)
    )
      closeSheet();
  };

  const openedVisible = !openedDismissed && event !== null && shouldShowOpened(event, lastVisit);
  const gallery = useEventGallery({
    eventId: eventId ?? "",
    userId: user?.id,
    // Leaving keeps the frames on screen until Home replaces the roll, but nothing can act on them.
    enabled: hasPhotos && !leavingEventPreview && !eventQuery.isError && !photosRevoked,
    canDeleteOthers: role === "organizer",
    canDelete: stage !== "underReview",
    frames,
    listed,
    filters: appliedFilters,
    showNotice,
  });

  const galleryCount =
    filterAddedByIds.length > 0
      ? participants
          .filter((participant) => filterAddedByIds.includes(participant.userId))
          .reduce((sum, participant) => sum + participant.photoCount, 0) || frames.length
      : filtersActive
        ? frames.length
        : eventPhotoCount(frames.length, event?.photoCount);
  // No frames for the applied filter (empty page or a failed fetch while filtered).
  const filterEmpty =
    filtersActive &&
    hasPhotos &&
    !photosQuery.isLoading &&
    !photosQuery.isFetching &&
    frames.length === 0 &&
    uploading.length === 0;

  // 10.4: a sent report says so on the roll for a few seconds, then the
  // param goes so coming back doesn't repeat it, as the arrival note does.
  // An organizer's own roll keeps showing them a frame they report.
  const sentNotice =
    reported === "frame" && role === "organizer"
      ? t("report:sent.organizerPhoto")
      : reported && REPORTED.includes(reported)
        ? t(`report:sent.${REPORTED_COPY_KEY[reported]}`)
        : null;
  useEffect(() => {
    if (!reported) return;
    const timer = setTimeout(() => router.setParams({ reported: undefined }), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [reported, router]);
  // A roll that closed in the last minute, by a cut or at the end of its film,
  // says it closed just now for the rest of this visit. A suspended roll shows
  // no closed state, so there the cut says so in the notice.
  const closedRecently =
    event?.galleryState === "CLOSED" && now.getTime() - new Date(closedOn(event)).getTime() < JUST_NOW_MS;
  const [closedJustNow, setClosedJustNow] = useState(false);
  const [suspendedCutNotice, setSuspendedCutNotice] = useState(false);
  if (closedRecently && !closedJustNow) {
    setClosedJustNow(true);
    if (event?.status === "SUSPENDED") setSuspendedCutNotice(true);
  }
  useEffect(() => {
    if (!suspendedCutNotice) return;
    const timer = setTimeout(() => setSuspendedCutNotice(false), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [suspendedCutNotice]);
  // A cancelled frame report reopens the frame it came from.
  const [resumed, setResumed] = useState<string | undefined>(undefined);
  if (resume !== resumed) {
    // Cleared again once handled, so the same frame can come back after another report.
    setResumed(resume);
    if (resume) gallery.onMoveFrame(resume);
  }
  useEffect(() => {
    if (resume) router.setParams({ resume: undefined });
  }, [resume, router]);

  const openReport = (params: { photoId?: string; userId?: string; number?: string }) => {
    if (eventId) router.push({ pathname: "/events/[id]/report", params: { id: eventId, ...params } });
  };

  /** After the sheet has gone: the report opens over the roll, and iOS drops it over a closing sheet. */
  const reportAfterSheet = (params: { userId?: string }) => {
    closeSheet();
    afterSheetCloses.current = () => openReport(params);
  };

  const onConfirmBlock = () => {
    if (!blockTarget || blockMutation.isPending) return;
    const { userId, name, over } = blockTarget;
    setBlockError(null);
    blockMutation.mutate(userId, {
      onSuccess: () => {
        setBlockTarget(null);
        // Their frames are gone for you now, the one on screen included.
        if (over === "viewer") gallery.onCloseFrame();
        else closeSheet();
        showNotice(t("report:block.done", { name }));
      },
      onError: (error) => setBlockError(getErrorMessage(error, t("report:block.failed"))),
    });
  };

  const onCancelBlock = () => {
    if (blockMutation.isPending) return;
    if (blockTarget?.over === "roll") closeSheet();
    setBlockTarget(null);
    setBlockError(null);
  };

  // 12.1: organizers see how many reports wait for them in the roll's menu. A
  // suspended roll is read-only (EVENT_SUSPENDED), so it has no Reports row.
  const canReviewReports = role === "organizer" && event?.status !== "SUSPENDED";
  const reportsQuery = useEventOpenReportsQuery(eventId, canReviewReports && !leavingEventPreview);
  const reportsToCheck = canReviewReports
    ? toCheckCount(groupOpenReports(reportsQuery.data ?? [], event?.usage.members ?? 0))
    : 0;

  const openFrame = gallery.openFrame;
  const ownsOpenFrame = !!openFrame && !!user && openFrame.photo.addedById === user.id;
  // Only someone still on the event can be blocked from their frame: a leaver
  // has no name to show, and a block needs an event in common. Someone already
  // blocked only shows up on an event you organize, and Unblock is in People.
  const openFrameOwner =
    openFrame && !ownsOpenFrame
      ? participants.find((participant) => participant.userId === openFrame.photo.addedById)
      : undefined;
  const blockableFrameOwner = openFrameOwner && !openFrameOwner.isBlockedByCaller ? openFrameOwner : null;

  const organizerCount = participants.filter((participant) => participant.accessLevel === "ORGANIZER").length;
  const leaveState = leaveMenuState({ role, organizerCount, memberCount: participants.length });

  return {
    ...gallery,
    loadMore: () => {
      if (photosQuery.hasNextPage && !photosQuery.isFetching) void photosQuery.fetchNextPage();
    },
    hasMore: photosQuery.hasNextPage,
    loadingMore: photosQuery.isFetchingNextPage,
    galleryError: photosQuery.isError,
    event,
    participants,
    frames: gallery.visibleFrames,
    role,
    stage,
    now,
    lastDay: event ? isEventLastDay(event, now) : false,
    isLoading,
    refreshing,
    currentUserId: user?.id,
    uploading,
    localFileFor,
    onPreviewReady: releaseLocalFile,
    queue: summarizeQueue(queue),
    queueRunning: queue.running,
    // Offline, what waits in the queue waits for the connection, not its turn.
    queueOffline: !queueOnline,
    closedWhileSending,
    isFull,
    leftBytes,
    roomCheck,
    preparing,
    notice: queue.storageError
      ? t("result.localStorage")
      : (notice ?? sentNotice ?? (suspendedCutNotice ? t("result.cut") : null)),
    closedJustNow,
    openedVisible,
    sheet: shownSheet,
    arrivalNote: notesAskOpen ? null : arrivalNote,
    notesAsk: { justJoined: arrival === "joined", edge: arrivalNote, onVisibleChange: setNotesAskOpen },
    isLeaving: leaveEventMutation.isPending,
    leavePhotos,
    leaveFrameCount,
    leaveClosed,
    leaveError,
    removing,
    isRemoving: removeParticipantMutation.isPending,
    person,
    blockTarget,
    viewerBlocking:
      blockTarget?.over === "viewer"
        ? { name: blockTarget.name, busy: blockMutation.isPending, error: blockError }
        : null,
    rollBlocking:
      blockTarget?.over === "roll"
        ? { name: blockTarget.name, busy: blockMutation.isPending, error: blockError }
        : null,
    draftFilters,
    filterActive: filtersActive,
    filtersOpen,
    galleryCount,
    filterEmpty,
    onOpenFilters: () => {
      setDraftFilters(appliedFilters);
      setFiltersOpen(true);
    },
    onCloseFilters: () => setFiltersOpen(false),
    onToggleFilterAddedBy: (userId: string) =>
      setDraftFilters((current) => ({
        ...current,
        addedByIds: toggleAddedByPerson(current.addedByIds, userId),
      })),
    onSetFilterAddedBy: (userIds: string[]) =>
      setDraftFilters((current) => ({
        ...current,
        addedByIds: userIds,
      })),
    onResetAddedByFilter: () =>
      setDraftFilters((current) => ({
        ...current,
        addedByIds: selectEveryoneAddedBy(),
      })),
    onChangeUploadedFrom: (value: string | null) =>
      setDraftFilters((current) => clampGalleryUploadedRange(current, "uploadedFrom", value)),
    onChangeUploadedTo: (value: string | null) =>
      setDraftFilters((current) => clampGalleryUploadedRange(current, "uploadedTo", value)),
    onResetFilters: () => setDraftFilters(DEFAULT_GALLERY_FILTERS),
    onApplyFilters: () => {
      setAppliedFilters(draftFilters);
      setFiltersOpen(false);
    },
    onClearFilters: () => {
      setDraftFilters(DEFAULT_GALLERY_FILTERS);
      setAppliedFilters(DEFAULT_GALLERY_FILTERS);
      setFiltersOpen(false);
    },
    onRefresh,
    onBack,
    onDismissOpened: () => setOpenedDismissed(true),
    onAddFirstPhotos: () => {
      setOpenedDismissed(true);
      void onAddPhotos();
    },
    onAddPhotos: () => void onAddPhotos(),
    onOpenUploads: openUploads,
    onSendWhatFits,
    onPickAgain,
    onDismissClosed,
    onOpenMenu: () => setSheet("menu"),
    /** A full roll's organizer: how to make room, from the footer. */
    onFreeUpSpace: () => setSheet("freeUpSpace"),
    onSelectToFreeUp: () => {
      closeSheet();
      gallery.onStartSelection();
    },
    onCloseSheet,
    onSheetClosed,
    onOpenPeople: () => {
      closeSheet();
      if (eventId) router.push(`/events/${eventId}/people`);
    },
    // Organizer invite screen: from Send the invite and Invite on the roll.
    onOpenInvite: () => {
      closeSheet();
      if (eventId) router.push(`/events/${eventId}/invite`);
    },
    onOpenSettings: () => {
      closeSheet();
      if (eventId) router.push(`/events/${eventId}/settings`);
    },
    onLeave: () => {
      if (leaveState === "needOrganizer") {
        setSheet("needOrganizer");
        return;
      }
      setLeavePhotos("KEEP");
      setLeaveError(null);
      setSheet("leave");
    },
    onChooseLeavePhotos: setLeavePhotos,
    onConfirmLeave,
    onCut,
    // Only an organizer's closed roll can be deleted; Leave is separate (see leaveMenuState).
    canDeleteEvent: role === "organizer" && event?.galleryState === "CLOSED" && event.status !== "SUSPENDED",
    canLeave: leaveState !== "hidden",
    onDeleteEvent: () => {
      deleteEvent.reset();
      setSheet("deleteEvent");
    },
    deleteEventDialog: deleteEvent.slip,
    // Someone else on the people list.
    onOpenPerson: (participant: EventParticipantResponseDto) => {
      setPerson(participant);
      setSheet("person");
    },
    canRemovePerson:
      role === "organizer" && event?.status === "ACTIVE" && !!person && person.accessLevel !== "ORGANIZER",
    onRemovePerson: () => {
      if (!person) return;
      setRemoving(person);
      setSheet("remove");
    },
    onReportPerson: () => {
      if (person) reportAfterSheet({ userId: person.userId });
    },
    onBlockPerson: () => {
      if (!person) return;
      setBlockError(null);
      setBlockTarget({ userId: person.userId, name: person.name || t("people.unknown"), over: "roll" });
      setSheet("block");
    },
    onUnblockPerson: () => {
      if (!person || unblockMutation.isPending) return;
      const name = person.name || t("people.unknown");
      unblockMutation.mutate(person.userId, {
        onSuccess: () => {
          closeSheet();
          showNotice(t("report:menu.unblocked", { name }));
        },
        onError: (error) => {
          closeSheet();
          showNotice(getErrorMessage(error));
        },
      });
    },
    canReviewReports,
    reportsToCheck,
    onOpenReports: () => {
      closeSheet();
      if (eventId) router.push({ pathname: "/events/[id]/reports", params: { id: eventId } });
    },
    // 10.6: anyone but an organizer can report the roll from its menu.
    onReportEvent: () => reportAfterSheet({}),
    // 10.1: someone else's frame, from the frame menu (09.3, 09.4). The viewer is closed by then.
    onReportFrame:
      openFrame && !ownsOpenFrame
        ? () => {
            openReport({ photoId: openFrame.photo.id, number: String(openFrame.number) });
          }
        : undefined,
    onBlockFrameOwner: blockableFrameOwner
      ? () => {
          setBlockError(null);
          setBlockTarget({
            userId: blockableFrameOwner.userId,
            name: blockableFrameOwner.name || t("people.unknown"),
            over: "viewer",
          });
        }
      : undefined,
    onCancelBlock,
    onConfirmBlock,
    onBackToPeople: () => {
      closeSheet();
      if (eventId) router.push(`/events/${eventId}/people`);
    },
    onConfirmRemove,
    onOpenRules: () => router.push("/terms-of-use"),
  };
};
