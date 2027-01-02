import { askAgainForBlankImages } from "@/components/ui/retrying-photo";
import { useEventGallery } from "./use-event-gallery";
import { useGalleryQuery, type GalleryPage, type SignedPhoto } from "../api/gallery";
import { useDeletingPhotos } from "../api/photo-deletes";
import { uploadingPhotos, summarizeQueue } from "../lib/upload-queue-view";
import { useAuth } from "@/context/auth-context";
import { getErrorMessage } from "@/lib/api/errors";
import { useLoadFailure } from "@/hooks/use-load-failure";
import { NOTICE_MS, useNotice } from "@/hooks/use-notice";
import { useOneAtATime } from "@/hooks/use-one-at-a-time";
import { usePullRefresh } from "@/hooks/use-pull-refresh";
import { useWhenInFront } from "@/hooks/use-when-in-front";
import { openLegalPage } from "@/lib/website";
import { useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { onlineManager } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useLeaveEventMutation } from "../api/mutations";
import { useDeleteEvent } from "./use-delete-event";
import { useEventParticipantsQuery, useEventQuery, useListedEvent } from "../api/queries";
import { useIsRefused } from "../api/refusals";
import { deleteWaitsFor, isDeletable } from "../lib/delete-event";
import { closedOn, hasEnded, inviteState } from "../lib/invite-status";
import { asksAboutPhotos, knownPhotoCount, leaveMenuState, mayBeInEvent } from "../lib/leave-event";
import { handOverLeftEvent } from "../lib/left-event";
import {
  DEFAULT_GALLERY_FILTERS,
  filteredPhotoCount,
  hasActiveGalleryFilters,
  type GalleryFilters,
} from "../lib/gallery-filters";
import {
  hasOpened,
  memberRole,
  eventStage,
  photosGone,
  galleryPhotos,
  sameNumbersTotal,
  type EventSheet,
  type GalleryPhoto,
  type PhotoNumbering,
} from "../lib/event-page";
import { photoActions, type PhotoOption } from "../lib/photo-options";
import { eventWithoutPhotos, participantsWithoutPhotos, without } from "../lib/photo-deletes";
import { eventPhotoCount, toEventPhotos } from "../lib/events";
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
import { useOrganizerReports } from "@/features/moderation/hooks/use-organizer-reports";

/** What the roll's page shows, read from its three queries. */
type EventOnScreen = {
  event: EventResponseDto;
  photos: PhotoResponseDto[];
  participants: EventParticipantResponseDto[];
};

/** Kept while leaving: the lists it is counted from go before the page does. */
type LeftEvent = EventOnScreen & { leavePhotoCount: number | null };

/** Whose frame owner is about to be blocked from the viewer (10.11). */
type BlockTarget = { userId: string; name: string; theyOrganize: boolean };

/** How a report hands back to the roll: `reported` once sent (10.4), `resume` to reopen the frame it left. */
const REPORTED = ["frame", "person", "roll"] as const;
const REPORTED_COPY_KEY = { frame: "photo", person: "person", roll: "event" } as const;
type ReportReturn = { reported?: (typeof REPORTED)[number]; resume?: string };

/** How recently a roll closed for it to say "Closed just now". */
const JUST_NOW_MS = 60 * 1000;

const NO_PAGES: GalleryPage[] = [];
const NO_PARTICIPANTS: EventParticipantResponseDto[] = [];

/** 07.1–07.11: the roll, through its whole life, for each role. */
export const useEventDetailScreen = () => {
  const { t } = useTranslation(["event", "report"]);
  const router = useRouter();
  const navigation = useNavigation<{ setParams: (params: ReportReturn) => void }>();
  const { id, arrival, reported, resume } = useLocalSearchParams<{ id: string; arrival?: string } & ReportReturn>();
  const eventId = Array.isArray(id) ? id[0] : id;
  const { user } = useAuth();
  // The roll as it was when Leave was confirmed. Leaving evicts its caches
  // before the screen is replaced, so it keeps showing this until then
  // instead of falling back to the loading spinner.
  const [leftEvent, setLeftEvent] = useState<LeftEvent | null>(null);
  const leavingEventPreview = leftEvent !== null;

  const eventQuery = useEventQuery(eventId, !leavingEventPreview);
  const listedEvent = useListedEvent(eventId);
  // Home's copy stands in until the event answers, and while it can't be reached. Once the
  // server says it's gone (404) or not yours (403), nothing does, the copy loaded before included,
  // until it answers with the event again.
  const eventRevoked = useIsRefused("event", eventId);
  const loadedEvent = eventQuery.data ?? listedEvent;
  // One sheet over the roll whose content changes, so one modal never opens
  // from another: iOS drops a modal presented while another is closing.
  const [sheet, setSheet] = useState<EventSheet | null>(null);
  // What waits for the sheet to be fully gone: the library picker can't open over it.
  const afterSheetCloses = useRef<(() => void) | null>(null);
  const closeSheet = () => setSheet(null);
  // A closed roll's organizer deletes it from the menu, through the same slip as in its settings.
  const deleteEvent = useDeleteEvent(loadedEvent, {
    onDeleted: () => {
      afterSheetCloses.current = deleteEvent.leaveIfDeleted;
      closeSheet();
    },
  });
  const isEventDeleted = deleteEvent.isDeleted;
  // While it's being deleted the answer is expected, and Home waits for its sheet to close: keep it until then.
  const eventNow = eventRevoked && !deleteEvent.isDeletingOrDeleted ? null : loadedEvent;
  // Photos being deleted are off the page and out of every count from the tap on.
  const { photos: deleting, counted: stillCounted } = useDeletingPhotos(eventId ?? "");
  const event = useMemo(
    () => leftEvent?.event ?? (eventNow && eventWithoutPhotos(eventNow, stillCounted)),
    [leftEvent, eventNow, stillCounted],
  );
  // A suspended roll's photos are hidden, and upcoming or closed rolls have none.
  const hasPhotos = event !== null && event.status !== "SUSPENDED" && event.galleryState === "OPEN";
  // The gallery's filter. Empty = everyone's photos, from any day.
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [appliedFilters, setAppliedFilters] = useState<GalleryFilters>(DEFAULT_GALLERY_FILTERS);
  const filterAddedByIds = appliedFilters.addedByIds;
  const filtersActive = hasActiveGalleryFilters(appliedFilters);
  const photosQuery = useGalleryQuery(
    eventId ?? "",
    hasPhotos && !leavingEventPreview,
    appliedFilters,
    event?.timezone,
    user?.id,
  );
  const participantsQuery = useEventParticipantsQuery(eventId, !leavingEventPreview);
  const reports = useOrganizerReports(event, { enabled: !leavingEventPreview });

  const leaveEventMutation = useLeaveEventMutation();
  const leave = useOneAtATime();
  const whenInFront = useWhenInFront();
  const queue = useUploadQueue(eventId);
  const queueOnline = useQueueOnline();
  // 06.6 asks about notes after a join, with the arrival note on its edge instead of under it.
  const [notesAskOpen, setNotesAskOpen] = useState(false);

  // When this device last looked, read once: the ticks stay for this visit.
  const [lastVisit] = useState(() => (eventId && user ? readLastVisit(user.id, eventId) : null));
  const [now, setNow] = useState(() => new Date());

  const { notice, showNotice } = useNotice();

  const [leavePhotos, setLeavePhotos] = useState<MemberPhotos>("KEEP");
  const [leaveError, setLeaveError] = useState<string | null>(null);
  const [blockTarget, setBlockTarget] = useState<BlockTarget | null>(null);
  const [blockError, setBlockError] = useState<string | null>(null);
  const blockMutation = useBlockMutation();
  const block = useOneAtATime();

  // Access taken away (403) or the roll gone (404): its frames go too, until the server answers with them again.
  const photosRevoked = useIsRefused("photos", eventId);
  // Offline, another filter's photos can't come: say so instead of showing the last filter's as if they matched.
  const filterOffline = photosQuery.isPlaceholderData && photosQuery.fetchStatus === "paused";
  const pages = (hasPhotos && !photosRevoked && !filterOffline && photosQuery.data?.pages) || NO_PAGES;
  // The grid's photos stay the same objects until the event's data changes, so
  // a tap or a clock tick doesn't render hundreds of tiles again.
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
    () => leftEvent?.participants ?? participantsWithoutPhotos(participantsQuery.data ?? NO_PARTICIPANTS, stillCounted),
    [leftEvent, participantsQuery.data, stillCounted],
  );
  // Someone who joined after the people were loaded has photos here but no name: load the people again. Once for
  // each new id, as someone who left stays without a name however often they're asked for.
  const people = leavingEventPreview ? undefined : participantsQuery.data;
  const reloadPeople = participantsQuery.refetch;
  const lookedUp = useRef(new Set<string>());
  useEffect(() => {
    if (!people) return;
    const known = new Set(people.map((person) => person.userId));
    const strangers = photos.flatMap(({ addedById: id }) =>
      id && id !== user?.id && !known.has(id) && !lookedUp.current.has(id) ? [id] : [],
    );
    if (strangers.length === 0) return;
    strangers.forEach((id) => lookedUp.current.add(id));
    void reloadPeople();
  }, [people, photos, user?.id, reloadPeople]);
  const role = event ? memberRole(event) : "viewer";
  const you = t("photo.you");
  const galleryCount = filteredPhotoCount(appliedFilters, photos.length, event, participants);
  const [numbering, setNumbering] = useState<PhotoNumbering>({ photos, total: galleryCount });
  const reloading = eventQuery.isFetching || photosQuery.isFetching;
  const total = (reloading ? sameNumbersTotal(numbering, photos) : null) ?? galleryCount;
  if (numbering.photos !== photos || numbering.total !== total) setNumbering({ photos, total });
  const hasPeople = !!(leftEvent ?? participantsQuery.data);
  const frames = useMemo(
    () => galleryPhotos(photos, hasPeople ? participants : null, user?.id, lastVisit, you, total),
    [photos, hasPeople, participants, user?.id, lastVisit, you, total],
  );
  // Uploading photos are always the caller's; hide them when filtering them out.
  const uploading =
    hasPhotos && (filterAddedByIds.length === 0 || (!!user?.id && filterAddedByIds.includes(user.id)))
      ? uploadingPhotos(queue.items, [...photos, ...deleting], frames[0]?.number ?? 0)
      : [];
  // What has landed counts at once, before the event and its photos are read again.
  const landing = queue.items.some((item) => item.status.kind === "uploaded");
  const shownCount = landing
    ? total + uploading.filter(({ item }) => item.status.kind === "uploaded").length
    : galleryCount;
  // Stage follows the whole gallery, not the filtered page (an empty filter is not an empty event).
  const stageFrameCount = eventPhotoCount(photos.length, event?.photoCount) + uploading.length;
  const stage = event ? eventStage(event, stageFrameCount) : "open";
  const leftBytes = event ? eventStorageLeftBytes(event) : null;
  // After joining, or opening an invite you're already on (06.6, 06.7).
  const ended = event !== null && hasEnded(event);
  const takesPhotos = (stage === "empty" || stage === "open" || stage === "upcoming") && !ended;
  const arrivalNote = useArrivalNote(role === "viewer" && takesPhotos);
  const isFull = leftBytes !== null && leftBytes <= 0 && takesPhotos && stage !== "upcoming";

  useEffect(() => {
    if (eventId && user?.id) writeLastVisit(user.id, eventId);
  }, [eventId, user?.id]);

  // The time left counts down while the roll is on screen.
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60 * 1000);
    return () => clearInterval(timer);
  }, []);

  // A roll that opens while it's on screen is fetched again, so it moves on to its next stage. One that closes
  // is by its own query. Home's copy doesn't count: the event is already being fetched behind it.
  const turned = !!eventQuery.data && hasOpened(eventQuery.data, now);
  const refetchEvent = eventQuery.refetch;
  useEffect(() => {
    if (turned) void refetchEvent({ cancelRefetch: false });
  }, [turned, refetchEvent]);

  // A failed load with nothing to show is the screen's error state; one behind a
  // roll already on screen (a refresh) is only a notice.
  const loadFailure = useLoadFailure(eventQuery, event !== null || isEventDeleted());
  // The first page of photos failing, with none on screen, is a failed load in the gallery's place.
  // A failed next page keeps the photos above it.
  const galleryFailure = useLoadFailure(
    {
      isPending: photosQuery.isPending || filterOffline,
      isError: photosQuery.isError,
      error: photosQuery.error,
      fetchStatus: photosQuery.fetchStatus,
    },
    !hasPhotos || leavingEventPreview || pages.length > 0,
  );

  const { refreshing, onRefresh } = usePullRefresh(async () => {
    setNow(new Date());
    // React Query would hold the reads until the network is back, without a word.
    if (!onlineManager.isOnline()) {
      showNotice(t("refresh.offline"));
      return;
    }
    const [refreshed] = await Promise.all([
      eventQuery.refetch(),
      participantsQuery.refetch(),
      reports.refresh(),
      ...(hasPhotos ? [photosQuery.refetch()] : []),
    ]);
    askAgainForBlankImages();
    // The roll stays on screen; say the refresh failed instead of leaving.
    if (refreshed.isError) showNotice(t("refresh.failed"));
  });

  const loadingMoreRef = useRef(false);
  const loadMore = async () => {
    // One at a time: offline it waits, and the list reaches its end again as the footer changes size.
    if (!photosQuery.hasNextPage || photosQuery.isFetchingNextPage || loadingMoreRef.current) return;
    loadingMoreRef.current = true;
    // After a reload under way or waiting for the network, not instead of it: the list won't ask again for the same end.
    const { data } =
      photosQuery.fetchStatus === "idle" ? photosQuery : await photosQuery.refetch({ cancelRefetch: false });
    // Not behind the list saved on this phone: one more page would make all of it count as loaded, and it may be old.
    if (data?.pages.every(({ signedAt }) => signedAt > 0)) await photosQuery.fetchNextPage({ cancelRefetch: false });
    loadingMoreRef.current = false;
  };

  // React Query forgets which of the two failed, a next page or a reload, as soon as another request starts.
  // Kept until that one ends, so the words under the photos stay the same meanwhile.
  const [nextPageFailed, setNextPageFailed] = useState(false);
  if (photosQuery.fetchStatus === "idle" && nextPageFailed !== photosQuery.isFetchNextPageError) {
    setNextPageFailed(photosQuery.isFetchNextPageError);
  }

  /** The next page of photos failed, or waits for the network. The ones above it stay. */
  const morePhotos =
    pages.length === 0
      ? null
      : photosQuery.hasNextPage && photosQuery.isPaused
        ? ("offline" as const)
        : photosQuery.isError && nextPageFailed
          ? ("failed" as const)
          : null;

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

  // Photos you added. An event that hasn't opened has none, and the list counts none for anyone
  // while it is suspended. A list that says none while one of yours is on the page, or on its way,
  // may be from before it landed, so it doesn't count.
  const listedPhotoCount =
    event?.galleryState === "UPCOMING"
      ? 0
      : event?.status === "SUSPENDED"
        ? null
        : knownPhotoCount({ data: participants, isError: participantsQuery.isError }, user?.id);
  const addedSome = queue.items.some(mayBeInEvent) || photos.some((photo) => photo.addedById === user?.id);
  const leavePhotoCount = leftEvent
    ? leftEvent.leavePhotoCount
    : addedSome
      ? listedPhotoCount || null
      : listedPhotoCount;
  const leaveInvite = event ? inviteState(event) : "open";
  const leaveCountsAsYours = event !== null && event.creatorId === user?.id && leaveInvite !== "closed" && !ended;

  const onConfirmLeave = () => {
    if (!eventId || !event || !leave.start()) return;
    const photosChoice = asksAboutPhotos(leavePhotoCount, leaveInvite === "closed") ? leavePhotos : "KEEP";
    setLeaveError(null);
    // Stop active readers before membership is revoked and their caches are
    // evicted, and keep the roll on screen until Home replaces it.
    setLeftEvent({ event, photos, participants, leavePhotoCount });
    leaveEventMutation.mutate(
      { eventId, photos: photosChoice },
      {
        onSuccess: () => {
          // Android crashes when the screen is replaced while its sheet is still closing.
          afterSheetCloses.current = () =>
            whenInFront(() => {
              // Home keeps its card, strip and all, while it goes (13.3).
              handOverLeftEvent({ event, photos: toEventPhotos(photos) });
              router.replace("/events");
            });
          closeSheet();
        },
        onError: (error) => {
          // The slip stays up, with the choice still selected, so a refusal can be read and retried.
          leave.finish();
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
    // Nor on the last filter's photos while the next one's load. A refresh that fails behind them takes
    // nothing away: only an event or photos the server refuses do.
    enabled: hasPhotos && !leavingEventPreview && !eventRevoked && !photosRevoked && !photosQuery.isPlaceholderData,
    canDeleteOthers: role === "organizer",
    canDelete: stage !== "underReview",
    frames,
    listed,
    filters: appliedFilters,
    timeZone: event?.timezone,
    showNotice,
  });

  // The applied filter was answered, and nothing matches it.
  const filterEmpty =
    filtersActive &&
    !galleryFailure &&
    hasPhotos &&
    !photosQuery.isLoading &&
    !photosQuery.isFetching &&
    frames.length === 0 &&
    uploading.length === 0;

  // The first photos are on their way and there are none to show yet.
  const photosWaiting =
    hasPhotos && !leavingEventPreview && photosQuery.isPending && !galleryFailure && uploading.length === 0;

  // 10.4: a sent report says so on the roll for a few seconds, then the
  // param goes so coming back doesn't repeat it, as the arrival note does. It is
  // this event's own param: `router.setParams` would change the screen in front.
  // An organizer's own roll keeps showing them a frame they report.
  const sentNotice =
    reported === "frame" && role === "organizer"
      ? t("report:sent.organizerPhoto")
      : reported && REPORTED.includes(reported)
        ? t(`report:sent.${REPORTED_COPY_KEY[reported]}`)
        : null;
  useEffect(() => {
    if (!reported) return;
    const timer = setTimeout(() => navigation.setParams({ reported: undefined }), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [reported, navigation]);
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

  const openReport = (params: { photoId?: string; userId?: string; from?: "grid" }) => {
    if (eventId) router.navigate({ pathname: "/events/[id]/report", params: { id: eventId, ...params } });
  };

  /** After the sheet has gone: the report opens over the roll, and iOS drops it over a closing sheet. */
  const reportAfterSheet = (params: { userId?: string }) => {
    closeSheet();
    afterSheetCloses.current = () => openReport(params);
  };

  const onConfirmBlock = () => {
    if (!blockTarget || !block.start()) return;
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
      onSettled: block.finish,
    });
  };

  const onCancelBlock = () => {
    if (blockMutation.isPending) return;
    setBlockTarget(null);
    setBlockError(null);
  };

  const openFrame = gallery.openFrame;
  const openFrameActions = openFrame && photoActions(openFrame, gallery.rights);

  /** `from` the grid, a cancelled report goes back there instead of into the photo. */
  const reportFrame = (frame: GalleryPhoto, from?: "grid") =>
    openReport({ photoId: frame.photo.id, ...(from ? { from } : {}) });
  const askToBlockOwner = ({ uploader }: GalleryPhoto) => {
    if (!uploader) return;
    setBlockError(null);
    setBlockTarget({
      userId: uploader.userId,
      name: uploader.name || t("people.unknown"),
      theyOrganize: uploader.accessLevel === "ORGANIZER",
    });
  };

  // What each option on a photo in the grid does, from its preview or a screen reader's actions.
  // Read when one is chosen, so every tile keeps the handler it has.
  const photoOptions = useRef<Record<PhotoOption, (frame: GalleryPhoto) => void> | null>(null);
  useLayoutEffect(() => {
    photoOptions.current = {
      save: gallery.onSaveFrame,
      share: gallery.onShareFrame,
      select: gallery.onSelectFrame,
      report: (frame) => reportFrame(frame, "grid"),
      block: askToBlockOwner,
      delete: gallery.onDeleteFrame,
    };
  });
  const onPhotoOption = useCallback(
    (option: PhotoOption, frame: GalleryPhoto) => photoOptions.current?.[option](frame),
    [],
  );

  const organizerCount = participants.filter((participant) => participant.accessLevel === "ORGANIZER").length;
  const memberCount = participants.length || (event?.usage.members ?? 0);
  const leaveState = leaveMenuState({ role, organizerCount, memberCount });

  return {
    ...gallery,
    loadMore: () => void loadMore(),
    /**
     * Only after a page that loaded, and not after a failure: the list reaches its end again as the
     * footer changes size, and would ask forever.
     */
    onEndReached: () => {
      if (pages.length > 0 && !photosQuery.isFetchNextPageError) void loadMore();
    },
    hasMore: photosQuery.hasNextPage,
    // After a failure its message stays, with the spinner in its button: a lower footer would move the photos.
    loadingMore: photosQuery.isFetchingNextPage && !photosQuery.isError,
    galleryError: photosQuery.isError,
    galleryFailure,
    morePhotos,
    retryingGallery: photosQuery.isFetching,
    onRetryGallery: () => {
      if (morePhotos === "failed") void loadMore();
      else void photosQuery.refetch();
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
    notesAsk: {
      after: arrival === "joined" ? ("joined" as const) : null,
      edge: arrivalNote,
      onVisibleChange: setNotesAskOpen,
    },
    isLeaving: leaveEventMutation.isPending,
    leavePhotos,
    leavePhotoCount,
    leaveInvite,
    leaveCountsAsYours,
    leaveError,
    blockTarget,
    openFrameActions,
    onSaveOpenFrame: () => openFrame && gallery.onSaveFrame(openFrame),
    onShareOpenFrame: () => openFrame && gallery.onShareFrame(openFrame),
    onDeleteOpenFrame: () => openFrame && gallery.onDeleteFrame(openFrame),
    blocking: blockTarget
      ? {
          name: blockTarget.name,
          youOrganize: role === "organizer",
          theyOrganize: blockTarget.theyOrganize,
          photosGone: event !== null && photosGone(event),
          busy: blockMutation.isPending,
          error: blockError,
        }
      : null,
    appliedFilters,
    filterActive: filtersActive,
    filtersOpen,
    galleryCount: shownCount,
    filterEmpty,
    onOpenFilters: () => setFiltersOpen(true),
    onCloseFilters: () => setFiltersOpen(false),
    onApplyFilters: (filters: GalleryFilters) => {
      setAppliedFilters(filters);
      setFiltersOpen(false);
    },
    onClearFilters: () => {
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
    // Leave is separate (see leaveMenuState).
    canDeleteEvent: role === "organizer" && event !== null && isDeletable(event) && event.status !== "SUSPENDED",
    canLeave: leaveState !== "hidden",
    deleteWaits: event ? deleteWaitsFor(event, reports.groups) : null,
    onDeleteEvent: () => {
      deleteEvent.reset();
      setSheet("deleteEvent");
    },
    deleteEventDialog: deleteEvent.slip,
    canReviewReports: reports.canReview,
    reportsToCheck: reports.toCheck,
    onOpenReports: () => {
      closeSheet();
      if (eventId) router.navigate({ pathname: "/events/[id]/reports", params: { id: eventId } });
    },
    // 10.6: anyone but an organizer can report the roll from its menu.
    onReportEvent: () => reportAfterSheet({}),
    // 10.1: someone else's frame, from the frame menu (09.3, 09.4). The viewer is closed by then.
    onReportFrame: openFrame && openFrameActions?.canReport ? () => reportFrame(openFrame) : undefined,
    onBlockFrameOwner: openFrame && openFrameActions?.canBlock ? () => askToBlockOwner(openFrame) : undefined,
    onPhotoOption,
    onCancelBlock,
    onConfirmBlock,
    onOpenRules: () => void openLegalPage("terms"),
  };
};
