import { useEventGallery } from "./use-event-gallery";
import { useGalleryQuery, type GalleryPage, type SignedPhoto } from "../api/gallery";
import { useDeletingPhotos } from "../api/photo-deletes";
import { uploadingPhotos, summarizeQueue } from "../lib/upload-queue-view";
import { useAuth } from "@/context/auth-context";
import { getErrorMessage, isApiError, isConnectionError } from "@/lib/api/errors";
import { useLoadFailure } from "@/hooks/use-load-failure";
import { usePullRefresh } from "@/hooks/use-pull-refresh";
import { openLegalPage } from "@/lib/website";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLeaveEventMutation } from "../api/mutations";
import { useDeleteEvent } from "./use-delete-event";
import { useEventParticipantsQuery, useEventQuery, useListedEvent } from "../api/queries";
import { closedOn } from "../lib/invite-status";
import { asksAboutPhotos, leaveMenuState } from "../lib/leave-event";
import { handOverLeftEvent } from "../lib/left-event";
import {
  clampGalleryUploadedRange,
  DEFAULT_GALLERY_FILTERS,
  filteredPhotoCount,
  hasActiveGalleryFilters,
  selectEveryoneAddedBy,
  toggleAddedByPerson,
  type GalleryFilters,
} from "../lib/gallery-filters";
import {
  hasOpened,
  isEventLastDay,
  memberRole,
  eventStage,
  galleryPhotos,
  sameNumbersTotal,
  type EventSheet,
  type PhotoNumbering,
} from "../lib/event-page";
import { eventWithoutPhotos, participantsWithoutPhotos, without } from "../lib/photo-deletes";
import { hasClosed, eventPhotoCount, toEventPhotos } from "../lib/events";
import { readLastVisit, writeLastVisit } from "../lib/event-visits";
import {
  dismissClosed,
  localFileFor,
  reconcileQueuePhotos,
  releaseLocalFile,
  useUploadQueue,
  useQueueOnline,
} from "../lib/upload-queue";
import type { EventParticipantResponseDto, EventResponseDto, MemberPhotos, PhotoResponseDto } from "../types";
import { eventStorageLeftBytes } from "../utils";
import { useAddPhotos } from "./use-add-photos";
import { useArrivalNote } from "./use-arrival-note";
import { useBlockMutation } from "@/features/moderation/api/mutations";
import { useEventOpenReportsQuery } from "@/features/moderation/api/queries";
import { groupOpenReports, toCheckCount } from "@/features/moderation/lib/report-groups";

/** What the roll's page shows, read from its three queries. */
type EventOnScreen = {
  event: EventResponseDto;
  photos: PhotoResponseDto[];
  participants: EventParticipantResponseDto[];
};

/** Whose frame owner is about to be blocked from the viewer (10.11). */
type BlockTarget = { userId: string; name: string };

/** How a report hands back to the roll: `reported` once sent (10.4), `resume` to reopen the frame it left. */
const REPORTED = ["frame", "person", "roll"] as const;
const REPORTED_COPY_KEY = { frame: "photo", person: "person", roll: "event" } as const;
type ReportReturn = { reported?: (typeof REPORTED)[number]; resume?: string };

/** How long a result stays in the footer. */
const NOTICE_MS = 4000;

/** How recently a roll closed for it to say "Closed just now". */
const JUST_NOW_MS = 60 * 1000;

const NO_PAGES: GalleryPage[] = [];
const NO_PARTICIPANTS: EventParticipantResponseDto[] = [];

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
  const listedEvent = useListedEvent(eventId);
  // Home's copy stands in until the event answers, and while it can't be reached. Once the
  // server says it's gone (404) or not yours (403), nothing does.
  const eventRevoked = isApiError(eventQuery.error) && [403, 404].includes(eventQuery.error.status ?? 0);
  const eventNow = eventQuery.data ?? (eventRevoked ? null : listedEvent);
  // Photos being deleted are off the page and out of every count from the tap on.
  const deleting = useDeletingPhotos(eventId ?? "");
  const event = useMemo(
    () => leftEvent?.event ?? (eventNow && eventWithoutPhotos(eventNow, deleting)),
    [leftEvent, eventNow, deleting],
  );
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
  const queue = useUploadQueue(eventId);
  const queueOnline = useQueueOnline();
  // After joining, or opening an invite you're already on (06.6, 06.7).
  const arrivalNote = useArrivalNote();
  // 06.6 asks about notes after a join, with the arrival note on its edge instead of under it.
  const [notesAskOpen, setNotesAskOpen] = useState(false);

  // When this device last looked, read once: the ticks stay for this visit.
  const [lastVisit] = useState(() => (eventId && user ? readLastVisit(user.id, eventId) : null));
  const [now, setNow] = useState(() => new Date());

  const [notice, setNotice] = useState<string | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // One sheet over the roll whose content changes, so one modal never opens
  // from another: iOS drops a modal presented while another is closing.
  const [sheet, setSheet] = useState<EventSheet | null>(null);
  const [leavePhotos, setLeavePhotos] = useState<MemberPhotos>("KEEP");
  const [leaveError, setLeaveError] = useState<string | null>(null);
  const [blockTarget, setBlockTarget] = useState<BlockTarget | null>(null);
  const [blockError, setBlockError] = useState<string | null>(null);
  const blockMutation = useBlockMutation();
  // What waits for the sheet to be fully gone: the library picker can't open over it.
  const afterSheetCloses = useRef<(() => void) | null>(null);
  const closeSheet = () => setSheet(null);
  // A closed roll's organizer deletes it from the menu, through the same slip as in its settings.
  const deleteEvent = useDeleteEvent(event, {
    onDeleted: () => {
      afterSheetCloses.current = deleteEvent.leaveIfDeleted;
      closeSheet();
    },
  });
  const isEventDeleted = deleteEvent.isDeleted;

  // Access taken away (403) or the roll gone (404): its frames go too.
  const photosRevoked = isApiError(photosQuery.error) && [403, 404].includes(photosQuery.error.status ?? 0);
  // Offline, another filter's photos can't come: say so instead of showing the last filter's as if they matched.
  const filterOffline = photosQuery.isPlaceholderData && photosQuery.fetchStatus === "paused";
  const pages = (hasPhotos && !photosRevoked && !filterOffline && photosQuery.data?.pages) || NO_PAGES;
  // The grid's photos stay the same objects until the event's data changes, so
  // a tap or a clock tick doesn't render hundreds of tiles again. The compiler
  // skips this hook (it has try/finally), so that is held by hand.
  // Each frame once, with when its page's links were signed. Pages can shift
  // as frames are added, so the same frame can be listed twice.
  const listed = useMemo(
    () =>
      new Map<string, SignedPhoto>(
        pages.flatMap((page) => page.items.map((photo) => [photo.id, { photo, signedAt: page.signedAt }] as const)),
      ),
    [pages],
  );
  const photos = useMemo(
    () =>
      leftEvent?.photos ??
      without(
        [...listed.values()].map((item) => item.photo),
        deleting,
      ),
    [leftEvent, listed, deleting],
  );
  useEffect(() => {
    // A filtered page is not the full gallery: do not mark queue items uploaded from it.
    if (eventId && hasPhotos && !filtersActive && photosQuery.data)
      reconcileQueuePhotos(
        eventId,
        photosQuery.data.pages.flatMap((page) => page.items),
      );
  }, [eventId, hasPhotos, filtersActive, photosQuery.data]);
  const participants = useMemo(
    () => leftEvent?.participants ?? participantsWithoutPhotos(participantsQuery.data ?? NO_PARTICIPANTS, deleting),
    [leftEvent, participantsQuery.data, deleting],
  );
  const role = event ? memberRole(event, participants, user?.id) : "viewer";
  const you = t("photo.you");
  const galleryCount = filteredPhotoCount(appliedFilters, photos.length, event, participants);
  const [numbering, setNumbering] = useState<PhotoNumbering>({ photos, total: galleryCount });
  const reloading = eventQuery.isFetching || photosQuery.isFetching;
  const total = (reloading ? sameNumbersTotal(numbering, photos) : null) ?? galleryCount;
  if (numbering.photos !== photos || numbering.total !== total) setNumbering({ photos, total });
  const frames = useMemo(
    () => galleryPhotos(photos, participants, user?.id, lastVisit, you, total),
    [photos, participants, user?.id, lastVisit, you, total],
  );
  // Uploading photos are always the caller's; hide them when filtering them out.
  const uploading =
    hasPhotos && (filterAddedByIds.length === 0 || (!!user?.id && filterAddedByIds.includes(user.id)))
      ? uploadingPhotos(queue.items, [...photos, ...deleting], frames[0]?.number ?? 0)
      : [];
  // Stage follows the whole gallery, not the filtered page (an empty filter is not an empty event).
  const stageFrameCount = eventPhotoCount(photos.length, event?.photoCount) + uploading.length;
  const stage = event ? eventStage(event, stageFrameCount) : "open";
  const leftBytes = event ? eventStorageLeftBytes(event) : null;
  const isFull = leftBytes !== null && leftBytes <= 0 && (stage === "open" || stage === "empty");

  useEffect(() => {
    if (eventId && user?.id) writeLastVisit(user.id, eventId);
  }, [eventId, user?.id]);

  // The time left counts down while the roll is on screen.
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60 * 1000);
    return () => clearInterval(timer);
  }, []);

  // A roll that opens or closes while it's on screen is fetched again, so it moves on to its next stage.
  // Home's copy doesn't count: the event is already being fetched behind it.
  const fetchedEvent = eventQuery.data;
  const turned = !!fetchedEvent && (hasOpened(fetchedEvent, now) || hasClosed(fetchedEvent, now));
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

  // A failed load with nothing to show is the screen's error state; one behind a
  // roll already on screen (a refresh) is only a notice.
  const loadFailure = useLoadFailure(eventQuery, event !== null || isEventDeleted());
  // The first page of photos failing, with none on screen, is a failed load in the gallery's place.
  // A failed next page keeps the photos above it, and a filtered fetch has its own empty state.
  const galleryFailure = useLoadFailure(
    {
      isPending: photosQuery.isPending || filterOffline,
      isError: photosQuery.isError,
      error: photosQuery.error,
      fetchStatus: photosQuery.fetchStatus,
    },
    !hasPhotos || photosRevoked || leavingEventPreview || (filtersActive && !filterOffline) || pages.length > 0,
  );

  const showNotice = (message: string) => {
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    setNotice(message);
    noticeTimer.current = setTimeout(() => setNotice(null), NOTICE_MS);
  };

  const { refreshing, onRefresh } = usePullRefresh(async () => {
    setNow(new Date());
    const [refreshed] = await Promise.all([
      eventQuery.refetch(),
      participantsQuery.refetch(),
      ...(hasPhotos ? [photosQuery.refetch()] : []),
    ]);
    // The roll stays on screen; say the refresh failed instead of leaving.
    if (refreshed.isError) {
      showNotice(isConnectionError(refreshed.error) ? t("refresh.offline") : t("refresh.failed"));
    }
  });

  const loadMore = async () => {
    if (!photosQuery.hasNextPage || photosQuery.isFetchingNextPage) return;
    // After a reload under way, not instead of it: the list won't ask again for the same end.
    if (photosQuery.isFetching) await photosQuery.refetch({ cancelRefetch: false });
    await photosQuery.fetchNextPage({ cancelRefetch: false });
  };

  const onBack = () => (router.canGoBack() ? router.back() : router.replace("/events"));

  const openUploads = useCallback(() => {
    if (eventId) router.navigate(`/events/${eventId}/uploads`);
  }, [eventId, router]);

  const addPhotos = useAddPhotos({
    eventId,
    userId: user?.id,
    leftBytes,
    photos,
    showNotice,
    onNoRoom: () => setSheet("room"),
    onNeedsAttention: openUploads,
  });

  const onSendWhatFits = () => {
    closeSheet();
    addPhotos.sendWhatFits();
  };

  const onPickAgain = () => {
    closeSheet();
    addPhotos.dropRoomCheck();
    afterSheetCloses.current = addPhotos.pick;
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
    const openCut = () => router.navigate({ pathname: "/events/[id]/end-early", params: { id: eventId } });
    if (sheet === null) {
      openCut();
      return;
    }
    closeSheet();
    afterSheetCloses.current = openCut;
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

  const gallery = useEventGallery({
    eventId: eventId ?? "",
    userId: user?.id,
    // Leaving keeps the frames on screen until Home replaces the roll, but nothing can act on them.
    // Nor on the last filter's photos while the next one's load.
    enabled:
      hasPhotos && !leavingEventPreview && !eventQuery.isError && !photosRevoked && !photosQuery.isPlaceholderData,
    canDeleteOthers: role === "organizer",
    canDelete: stage !== "underReview",
    frames,
    listed,
    filters: appliedFilters,
    showNotice,
  });

  // No frames for the applied filter (empty page or a failed fetch while filtered).
  const filterEmpty =
    filtersActive &&
    !filterOffline &&
    hasPhotos &&
    !photosQuery.isLoading &&
    !photosQuery.isFetching &&
    frames.length === 0 &&
    uploading.length === 0;

  // The first photos are on their way and there are none to show yet.
  const photosWaiting =
    hasPhotos && !leavingEventPreview && photosQuery.isPending && !galleryFailure && uploading.length === 0;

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
    if (eventId) router.navigate({ pathname: "/events/[id]/report", params: { id: eventId, ...params } });
  };

  /** After the sheet has gone: the report opens over the roll, and iOS drops it over a closing sheet. */
  const reportAfterSheet = (params: { userId?: string }) => {
    closeSheet();
    afterSheetCloses.current = () => openReport(params);
  };

  const onConfirmBlock = () => {
    if (!blockTarget || blockMutation.isPending) return;
    const { userId, name } = blockTarget;
    setBlockError(null);
    blockMutation.mutate(userId, {
      onSuccess: () => {
        setBlockTarget(null);
        // Their frames are gone for you now, the one on screen included.
        gallery.onCloseFrame();
        showNotice(t("report:block.done", { name }));
      },
      onError: (error) => setBlockError(getErrorMessage(error, t("report:block.failed"))),
    });
  };

  const onCancelBlock = () => {
    if (blockMutation.isPending) return;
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
    loadMore: () => void loadMore(),
    hasMore: photosQuery.hasNextPage,
    loadingMore: photosQuery.isFetchingNextPage,
    galleryError: photosQuery.isError,
    galleryFailure,
    retryingGallery: photosQuery.isFetching,
    onRetryGallery: () => {
      void photosQuery.refetch();
      if (eventQuery.isError) void eventQuery.refetch();
    },
    photosWaiting,
    /** Another filter's photos are on their way; the last one's stay until then. */
    filtering: photosQuery.isPlaceholderData && !filterOffline && !leavingEventPreview,
    event,
    participants,
    frames: gallery.visibleFrames,
    role,
    stage,
    now,
    lastDay: event ? isEventLastDay(event, now) : false,
    loadFailure,
    retryingLoad: eventQuery.isFetching,
    onRetryLoad: () => void eventQuery.refetch(),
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
    roomCheck: addPhotos.roomCheck,
    preparing: addPhotos.preparing,
    notice: queue.storageError
      ? t("result.localStorage")
      : (notice ?? sentNotice ?? (suspendedCutNotice ? t("result.cut") : null)),
    closedJustNow,
    sheet: shownSheet,
    arrivalNote: notesAskOpen ? null : arrivalNote,
    notesAsk: { justJoined: arrival === "joined", edge: arrivalNote, onVisibleChange: setNotesAskOpen },
    isLeaving: leaveEventMutation.isPending,
    leavePhotos,
    leaveFrameCount,
    leaveClosed,
    leaveError,
    blockTarget,
    viewerBlocking: blockTarget ? { name: blockTarget.name, busy: blockMutation.isPending, error: blockError } : null,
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
    onAddPhotos: addPhotos.pick,
    onOpenUploads: openUploads,
    onSendWhatFits,
    onPickAgain,
    onDismissClosed,
    onOpenMenu: () => setSheet("menu"),
    /** A full event's organizer: how to free up space, from the footer. */
    onFreeUpSpace: () => setSheet("freeUpSpace"),
    /** A full event's participant: who can free up space. */
    onShowFull: () => setSheet("fullNotice"),
    /** An event under review: why nobody can add photos. */
    onShowOnHold: () => setSheet("onHoldNotice"),
    onSelectToFreeUp: () => {
      closeSheet();
      gallery.onStartSelection();
    },
    onCloseSheet,
    onSheetClosed,
    onOpenPeople: () => {
      closeSheet();
      if (eventId) router.navigate(`/events/${eventId}/people`);
    },
    // Organizer invite screen: from Send the invite and Invite on the roll.
    onOpenInvite: () => {
      closeSheet();
      if (eventId) router.navigate(`/events/${eventId}/invite`);
    },
    onOpenSettings: () => {
      closeSheet();
      if (eventId) router.navigate(`/events/${eventId}/settings`);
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
    canReviewReports,
    reportsToCheck,
    onOpenReports: () => {
      closeSheet();
      if (eventId) router.navigate({ pathname: "/events/[id]/reports", params: { id: eventId } });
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
          });
        }
      : undefined,
    onCancelBlock,
    onConfirmBlock,
    onOpenRules: () => void openLegalPage("terms"),
  };
};
