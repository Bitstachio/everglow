import { useFocusEffect } from "expo-router";
import { useReduceMotion } from "@/hooks/use-reduce-motion";
import { useAccessAlert } from "@/hooks/use-access-alert";
import { NOTICE_MS } from "@/hooks/use-notice";
import { useQueryClient } from "@tanstack/react-query";
import { onAccountCleared } from "@/lib/account-cleared";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import Share from "react-native-share";
import { messageForApiErrorCode } from "@/lib/api/error-messages";
import { getErrorMessage, isConnectionError } from "@/lib/api/errors";
import { lift, tick } from "@/lib/haptics";
import { keepScreenOn } from "@/lib/keep-screen-on";
import { readAllGalleryPhotos, type SignedPhoto } from "../api/gallery";
import { eventsKeys } from "../api/keys";
import { useRefreshEventAfterUpload } from "../api/mutations";
import { useDeletePhotosMutation, useRefusedWhileAway } from "../api/photo-deletes";
import { useRenewEventPhoto } from "../api/queries";
import { isRefusal } from "../api/refusals";
import {
  isGonePhotoError,
  prepareSharedPhotos,
  requestLibraryAddAccess,
  saveEventPhoto,
} from "../api/save-event-photos";
import { galleryFilterKey, type GalleryFilters } from "../lib/gallery-filters";
import type { GalleryPhoto } from "../lib/event-page";
import type { HeldTile } from "../lib/hold-preview";
import { without } from "../lib/photo-deletes";
import { canDeletePhoto, type PhotoRights } from "../lib/photo-options";
import type { PhotoResponseDto } from "../types";

type Props = {
  eventId: string;
  userId?: string;
  /** Whether actions may run. Frames stay visible without it, for example while leaving. */
  enabled: boolean;
  isOrganizer: boolean;
  /** Everglow reviews the event: until then everyone can only delete their own photos. */
  onHold: boolean;
  frames: GalleryPhoto[];
  /** The contact sheet's frames by id, with when their links were signed. */
  listed: Map<string, SignedPhoto>;
  /** Applied gallery filters — Save all / Select all follow the same scope. */
  filters?: GalleryFilters;
  /** The event's time zone, for the filter by day. */
  timeZone?: string;
  showNotice: (message: string) => void;
};

type Busy = "prepare" | "save" | "share";
/** A job under way on the event's photos: one at a time. */
type Task = { signal: AbortSignal; active: () => boolean; scopeGone: () => boolean; finish: () => void };
type Progress = { kind: "save" | "share"; done: number; total: number };

const isAbort = (error: unknown) => error instanceof Error && error.name === "AbortError";

/** Chapter 09 actions share one lock and are cancelled when the visible roll/account changes. */
export const useEventGallery = ({
  eventId,
  userId,
  enabled,
  isOrganizer,
  onHold,
  frames,
  listed,
  filters,
  timeZone,
  showNotice,
}: Props) => {
  const { t } = useTranslation("event");
  const showAccessAlert = useAccessAlert();
  const queryClient = useQueryClient();
  const renewPhoto = useRenewEventPhoto(eventId);
  const deletePhotos = useDeletePhotosMutation(eventId);
  const refusedWhileAway = useRefusedWhileAway(eventId);
  const refreshEvent = useRefreshEventAfterUpload();
  const [openId, setOpenId] = useState<string | null>(null);
  // The photo held in the grid, and the tile it was lifted from.
  const [held, setHeld] = useState<{ id: string; tile: HeldTile } | null>(null);
  // The photos marked, or null while none are being marked.
  const [marked, setMarked] = useState<PhotoResponseDto[] | null>(null);
  const [deleted, setDeleted] = useState<Set<string>>(new Set());
  const [deleteTargets, setDeleteTargets] = useState<PhotoResponseDto[] | null>(null);
  // The question last answered with Delete: a second quick tap on it does nothing.
  const confirmedTargets = useRef<PhotoResponseDto[] | null>(null);
  const refusedAt = useRef(0);
  // Selected as well, but someone else's: only a deletion from the selection leaves any behind.
  const [othersStay, setOthersStay] = useState(0);
  const [saveAllPhotos, setSaveAllPhotos] = useState<PhotoResponseDto[] | null>(null);
  const [includeMine, setIncludeMine] = useState(false);
  // What the last save of several frames didn't save, for "Retry N unsaved".
  const [unsaved, setUnsaved] = useState<string[]>([]);
  const [busy, setBusy] = useState<Busy | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  // Frames that save of several did save, so trying again saves only the rest.
  const saved = useRef(new Set<string>());
  // Frames read for Select all or Save all that the contact sheet hasn't paged in.
  const bulk = useRef(new Map<string, SignedPhoto>());
  const pendingSave = useRef<string[] | null>(null);
  const job = useRef<AbortController | null>(null);
  const scopeRef = useRef<AbortController | null>(null);
  const filterScope = filters ? (galleryFilterKey(filters) ?? "") : "";
  const scope = `${eventId}:${userId ?? ""}:${enabled}:${filterScope}`;
  const [stateScope, setStateScope] = useState(scope);
  if (stateScope !== scope) {
    setStateScope(scope);
    setOpenId(null);
    setHeld(null);
    setMarked(null);
    setDeleted(new Set());
    setDeleteTargets(null);
    setSaveAllPhotos(null);
    setUnsaved([]);
    setBusy(null);
    setProgress(null);
  }
  useEffect(() => {
    const controller = new AbortController();
    scopeRef.current = controller;
    saved.current = new Set();
    bulk.current = new Map();
    pendingSave.current = null;
    const unsubscribe = onAccountCleared(() => controller.abort());
    return () => {
      unsubscribe();
      controller.abort();
      if (scopeRef.current === controller) scopeRef.current = null;
    };
  }, [scope]);

  // Photos refused after the page closed came back while nobody looked: say so now.
  const { count: refusedAway, unconfirmed: awayUnconfirmed, clear: clearRefusedAway } = refusedWhileAway;
  useEffect(() => {
    if (!enabled || refusedAway === 0) return;
    showNotice(t(awayUnconfirmed ? "gallery.deleteUnconfirmed" : "gallery.deleteFailed", { count: refusedAway }));
    clearRefusedAway();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each count held
  }, [enabled, refusedAway]);

  // The grid's tiles render again only when what they're given changes.
  const visibleFrames = useMemo(() => frames.filter((frame) => !deleted.has(frame.photo.id)), [frames, deleted]);
  const openFrame = (enabled && visibleFrames.find((frame) => frame.photo.id === openId)) || null;
  const visibleId = openFrame?.photo.id ?? null;
  const [previousVisibleId, setPreviousVisibleId] = useState(visibleId);
  if (previousVisibleId !== visibleId) {
    setPreviousVisibleId(visibleId);
    if (previousVisibleId === openId && !openFrame) setOpenId(null);
  }
  const heldFrame = (enabled && visibleFrames.find((frame) => frame.photo.id === held?.id)) || null;
  // Its photo left the page: the preview doesn't come back with it.
  if (held && !heldFrame) setHeld(null);
  // Another screen in front, as from a notification, ends the preview and what was chosen in it.
  useFocusEffect(useCallback(() => () => setHeld(null), []));
  const selectedPhotos = enabled && marked ? marked.filter((photo) => !deleted.has(photo.id)) : [];
  const selectedIds = new Set(selectedPhotos.map((photo) => photo.id));
  // The same object until one of them changes: every tile is given it.
  const canDeleteOthers = isOrganizer && !onHold;
  const rights = useMemo<PhotoRights>(() => ({ userId, canDeleteOthers }), [userId, canDeleteOthers]);
  const deletable = (photo: PhotoResponseDto) => canDeletePhoto(photo, rights);
  const selectedDeletable = selectedPhotos.filter(deletable);
  // One that is still marked can be saved again from there.
  const shownUnsaved = enabled ? unsaved.filter((id) => !deleted.has(id) && !selectedIds.has(id)) : [];

  /** The newest copy of a frame's links: the contact sheet's, or a bulk read's if that's newer. */
  const signed = (photo: PhotoResponseDto): SignedPhoto => {
    const copies = [listed.get(photo.id), bulk.current.get(photo.id)].filter((copy) => copy !== undefined);
    // A frame known only from an older render has links of unknown age: renew them.
    return copies.sort((a, b) => b.signedAt - a.signedAt)[0] ?? { photo, signedAt: 0 };
  };
  const byId = (ids: string[]) => {
    const known = new Map(
      [...frames.map((frame) => frame.photo), ...(marked ?? []), ...(saveAllPhotos ?? [])].map((photo) => [
        photo.id,
        photo,
      ]),
    );
    return ids.flatMap((id) => {
      const photo = known.get(id) ?? bulk.current.get(id)?.photo;
      return photo ? [signed(photo)] : [];
    });
  };

  /**
   * Saving, sharing and deleting each take the mark off the photos they are
   * done with. What they couldn't do stays marked, to try again, and marking
   * ends with the last mark.
   */
  const unmark = (ids: string[]) =>
    setMarked((previous) => {
      const left = previous?.filter((photo) => !ids.includes(photo.id)) ?? [];
      return left.length === previous?.length ? previous : left.length ? left : null;
    });

  const markGone = (ids: string[]) => {
    if (!ids.length) return;
    setDeleted((previous) => new Set([...previous, ...ids]));
    void refreshEvent(eventId).catch(() => undefined);
  };

  const start = (kind: Busy): Task | null => {
    const scopeAbort = scopeRef.current;
    if (!enabled || !userId || job.current || !scopeAbort || scopeAbort.signal.aborted) return null;
    const controller = new AbortController();
    const stop = () => controller.abort();
    scopeAbort.signal.addEventListener("abort", stop);
    job.current = controller;
    setBusy(kind);
    return {
      signal: controller.signal,
      active: () => !controller.signal.aborted,
      /** The roll or account changed: leave state alone, it was reset already. */
      scopeGone: () => scopeAbort.signal.aborted,
      finish: () => {
        scopeAbort.signal.removeEventListener("abort", stop);
        if (job.current === controller) job.current = null;
        if (!scopeAbort.signal.aborted) {
          setBusy(null);
          setProgress(null);
        }
      },
    };
  };

  /**
   * Shows a photo in the viewer. A question about deleting another one ends
   * with it: the photo behind that question is always the one it deletes.
   */
  const showPhoto = useCallback((id: string) => {
    setOpenId(id);
    setDeleteTargets((asked) => (asked?.every((photo) => photo.id === id) ? asked : null));
  }, []);

  /** Says what failed, or that the API couldn't be reached when that is why. */
  const showFailure = (error: unknown, message: string) =>
    showNotice(isConnectionError(error) ? getErrorMessage(error) : message);

  /** Starts a job unless another is under way, and ends it however it goes. */
  const run = (kind: Busy, work: (task: Task) => Promise<void>, onFailure: (error: unknown, task: Task) => void) => {
    const task = start(kind);
    if (!task) return;
    void work(task)
      .catch((error: unknown) => onFailure(error, task))
      .finally(task.finish);
  };

  /**
   * Saves frames to Photos, one at a time. A save of several remembers what it
   * saved, so Retry or another Save all saves only the rest; a frame saved on
   * its own counts toward that but never clears what's still unsaved.
   */
  const savePhotos = async (task: Task, ids: string[], kind: "frame" | "batch") => {
    const rest = kind === "batch" ? ids.filter((id) => !saved.current.has(id)) : ids;
    if (kind === "batch" && rest.length === 0) saved.current.clear();
    const pending = rest.length ? rest : ids;
    const failed: string[] = [];
    const gone: string[] = [];
    let failure: unknown;
    let done = 0;
    // A frame saved on its own counts only while a save of several is unfinished.
    const remembers = kind === "batch" || unsaved.length > 0;
    if (!(await requestLibraryAddAccess())) {
      if (task.active()) showAccessAlert("savePhotos");
      return;
    }
    const photos = byId(pending);
    setProgress({ kind: "save", done: 0, total: photos.length });
    let tried = 0;
    const letSleep = keepScreenOn();
    for (const item of photos) {
      if (!task.active()) {
        // Stopped: what wasn't tried stays unsaved.
        failed.push(...photos.slice(tried).map(({ photo }) => photo.id));
        break;
      }
      const { photo, signedAt } = item;
      tried += 1;
      try {
        await saveEventPhoto(photo, signedAt, task.signal);
        done += 1;
        if (remembers) saved.current.add(photo.id);
      } catch (error) {
        if (isGonePhotoError(error)) gone.push(photo.id);
        else {
          failed.push(photo.id);
          failure = error;
        }
      }
      if (task.active()) setProgress({ kind: "save", done: tried, total: photos.length });
    }
    letSleep();
    if (task.scopeGone()) return;
    const stopped = !task.active();
    markGone(gone);
    unmark(ids.filter((id) => !failed.includes(id)));

    if (kind === "batch") {
      setUnsaved(failed);
      if (!failed.length) saved.current.clear();
    } else {
      // On its own, a frame only leaves the list once it's saved or gone.
      const left = unsaved.filter((id) => !(done && id === ids[0]) && !gone.includes(id));
      setUnsaved(left);
      if (!left.length) saved.current.clear();
    }

    const total = photos.length - gone.length;
    if (total === 0) showNotice(t("result.gone", { count: gone.length }));
    else if (done === total) showNotice(t("result.saved", { count: done }));
    else if (done === 0) {
      if (!stopped) showFailure(failure, t("result.saveFailed"));
    } else showNotice(t(stopped ? "result.savedBeforeStop" : "result.savedSome", { saved: done, total }));
  };
  const save = (ids: string[], kind: "frame" | "batch") => {
    if (!ids.length) return;
    run(
      "save",
      (task) => savePhotos(task, ids, kind),
      (error, task) => {
        if (!task.scopeGone()) showNotice(getErrorMessage(error, t("result.saveFailed")));
      },
    );
  };

  /**
   * Shares local copies, never signed links. The files outlive the share sheet
   * (Android's receiving app may still be reading them) until the next share.
   */
  const sharePhotos = async (task: Task, ids: string[]) => {
    const photos = byId(ids);
    let gone = 0;
    setProgress({ kind: "share", done: 0, total: photos.length });
    // Not while the share sheet is open: that waits for a tap.
    const files = await prepareSharedPhotos(photos, {
      signal: task.signal,
      onProgress: (done) => {
        if (task.active()) setProgress({ kind: "share", done, total: photos.length });
      },
      // Someone deleted it: it comes off the page and out of the marks, and the rest are shared.
      onGone: (id) => {
        if (task.scopeGone()) return;
        gone += 1;
        markGone([id]);
        unmark([id]);
      },
    }).finally(keepScreenOn());
    if (!task.active()) return;
    if (!files.length) return showNotice(t("result.gone", { count: gone }));
    const { success } = await Share.open({
      urls: files.map((file) => file.uri),
      type: "image/*",
      failOnCancel: false,
    });
    if (task.scopeGone()) return;
    // Closed without picking an app: the photos stay marked.
    if (success) unmark(ids);
    if (gone) showNotice(t("gallery.shareLeftOut", { count: gone }));
  };
  const share = (ids: string[]) => {
    if (!ids.length) return;
    run(
      "share",
      (task) => sharePhotos(task, ids),
      (error, task) => {
        if (task.scopeGone() || isAbort(error)) return;
        showFailure(error, t("gallery.shareFailed"));
      },
    );
  };

  const readAll = async (task: Task, action: "save" | "select") => {
    const photos = await readAllGalleryPhotos(queryClient, eventId, task.signal, filters, timeZone);
    if (!task.active()) return;
    photos.forEach((item) => bulk.current.set(item.photo.id, item));
    const all = photos.map((item) => item.photo);
    if (action === "select") setMarked(all);
    else {
      setIncludeMine(false);
      setSaveAllPhotos(all);
    }
  };
  const prepareAll = (action: "save" | "select") =>
    run(
      "prepare",
      (task) => readAll(task, action),
      (error, task) => {
        if (task.active()) showNotice(getErrorMessage(error, t("gallery.loadFailed")));
        if (!isRefusal(error)) return;
        // Perhaps not theirs any more: the page asks for both again, and shows them or says why not.
        for (const queryKey of [eventsKeys.detail(eventId), eventsKeys.photos(eventId)])
          void queryClient.invalidateQueries({ queryKey });
      },
    );

  /**
   * The photos go at the tap, and the server is asked behind them, also if the
   * page closes. Any it refuses come back, marked again if they were. With the
   * page closed, the event page says so the next time it shows.
   */
  const confirmDelete = async () => {
    if (!deleteTargets || confirmedTargets.current === deleteTargets) return;
    confirmedTargets.current = deleteTargets;
    const targets = deleteTargets.filter(deletable);
    setDeleteTargets(null);
    if (!targets.length) {
      // Allowed when it was asked, and not any more: someone changed their role, or the event went on hold.
      const why = messageForApiErrorCode(onHold ? "EVENT_UNDER_REVIEW" : "ORGANIZER_ONLY");
      if (deleteTargets?.length && why) showNotice(why);
      return;
    }
    const scopeAbort = scopeRef.current;
    const wereMarked = marked !== null;
    unmark(targets.map((photo) => photo.id));
    if (targets.some((photo) => photo.id === openId)) setOpenId(null);

    let signedOut = false;
    const unsubscribe = onAccountCleared(() => {
      signedOut = true;
    });
    const result = await deletePhotos.mutateAsync(targets);
    const { refused, unconfirmed } = result;
    unsubscribe();
    if (signedOut) return;
    if (!scopeRef.current) {
      if (refused.length) refusedWhileAway.hold(result);
      return;
    }
    // Not under another filter: the photos may not be on the page there.
    if (refused.length && wereMarked && scopeRef.current === scopeAbort)
      setMarked((previous) => [...without(previous ?? [], refused), ...refused]);
    // The message about a photo that couldn't go isn't replaced by one about a photo that did.
    if (refused.length) {
      refusedAt.current = Date.now();
      showNotice(t(unconfirmed ? "gallery.deleteUnconfirmed" : "gallery.deleteFailed", { count: refused.length }));
    } else if (Date.now() - refusedAt.current >= NOTICE_MS) {
      showNotice(t("gallery.deleted", { count: targets.length }));
    }
  };

  const onRetryFrame = async () => {
    const signal = scopeRef.current?.signal;
    if (!openFrame || !enabled || !signal) throw new Error("No visible frame");
    // Only this frame's link, written into the contact sheet so it opens with it next time.
    // A frame that's gone answers 404. The viewer loads the renewed links it resolves with.
    return renewPhoto(openFrame.photo.id, signal);
  };

  // Read when a tile is tapped, so a change of state never hands every tile a new handler.
  const selecting = marked !== null;
  const reduceMotion = useReduceMotion();
  const live = useRef({ selecting, locked: true, reduceMotion });
  useLayoutEffect(() => {
    live.current = { selecting, locked: !enabled || busy !== null, reduceMotion };
  }, [selecting, enabled, busy, reduceMotion]);
  const toggle = useCallback((frame: GalleryPhoto) => {
    if (live.current.locked) return;
    tick();
    setMarked((previous) =>
      previous?.some((photo) => photo.id === frame.photo.id)
        ? previous.filter((photo) => photo.id !== frame.photo.id)
        : [...(previous ?? []), frame.photo],
    );
  }, []);
  const onOpenFrame = useCallback(
    (frame: GalleryPhoto) => {
      if (live.current.selecting) toggle(frame);
      else showPhoto(frame.photo.id);
    },
    [toggle, showPhoto],
  );
  const givesWay = useCallback(() => {
    const { selecting, locked, reduceMotion } = live.current;
    return !selecting && !locked && !reduceMotion;
  }, []);
  const onHoldFrame = useCallback(
    (frame: GalleryPhoto, tile: HeldTile) => {
      if (live.current.selecting) toggle(frame);
      else if (!live.current.locked) {
        lift();
        setHeld({ id: frame.photo.id, tile });
      }
    },
    [toggle],
  );
  const saveCandidates = saveAllPhotos?.filter((photo) => includeMine || photo.addedById !== userId) ?? [];
  return {
    visibleFrames,
    openFrame,
    selecting: enabled && selecting,
    /** Whether selecting can start now: not while photos load for another filter, or a save runs. */
    canSelect: enabled && !busy,
    selectedIds,
    selectedCount: selectedPhotos.length,
    selectedDeletableCount: selectedDeletable.length,
    busy,
    progress,
    unsavedCount: shownUnsaved.length,
    saveAllPhotos,
    includeMine,
    saveCount: saveCandidates.length,
    ownPhotoCount: saveAllPhotos?.filter((photo) => photo.addedById === userId).length ?? 0,
    deleteTargets: enabled ? deleteTargets : null,
    othersStay,
    onOpenFrame,
    onCloseFrame: () => {
      setOpenId(null);
      setDeleteTargets(null);
    },
    onMoveFrame: showPhoto,
    onRetryFrame,
    onSelectFrame: toggle,
    rights,
    /** The photo previewed over the grid, until it is closed or gone. */
    held: held && heldFrame ? { frame: heldFrame, tile: held.tile } : null,
    givesWay,
    onHoldFrame,
    onCloseHeld: () => setHeld(null),
    /** Selection with nothing selected yet: from Select, or to free up space. */
    onStartSelection: () => {
      if (enabled && !busy) setMarked((previous) => previous ?? []);
    },
    onCancelSelection: () => {
      if (!busy) setMarked(null);
    },
    onSelectAll: () => prepareAll("select"),
    onSaveAll: () => prepareAll("save"),
    onCloseSaveAll: () => setSaveAllPhotos(null),
    onToggleIncludeMine: () => setIncludeMine((value) => !value),
    onConfirmSaveAll: () => {
      pendingSave.current = saveCandidates.map((photo) => photo.id);
      setSaveAllPhotos(null);
    },
    onSaveSheetClosed: () => {
      const ids = pendingSave.current;
      pendingSave.current = null;
      if (ids) save(ids, "batch");
    },
    onSaveFrame: (frame: GalleryPhoto) => save([frame.photo.id], "frame"),
    onSaveSelection: () =>
      save(
        selectedPhotos.map((photo) => photo.id),
        "batch",
      ),
    onRetrySave: () => save(shownUnsaved, "batch"),
    onDismissUnsaved: () => {
      if (busy) return;
      setUnsaved([]);
      saved.current.clear();
    },
    /** Stops the running save or share; what it hadn't done yet is left undone. */
    onStopExport: () => {
      if (busy === "save" || busy === "share") job.current?.abort();
    },
    onShareFrame: (frame: GalleryPhoto) => share([frame.photo.id]),
    onShareSelection: () => share(selectedPhotos.map((photo) => photo.id)),
    onDeleteFrame: (frame: GalleryPhoto) => {
      if (!deletable(frame.photo)) return;
      setOpenId((open) => (open === frame.photo.id ? open : null));
      setDeleteTargets([frame.photo]);
      setOthersStay(0);
    },
    onDeleteSelection: () => {
      setOthersStay(selectedPhotos.length - selectedDeletable.length);
      setDeleteTargets(selectedDeletable);
    },
    onCancelDelete: () => setDeleteTargets(null),
    onConfirmDelete: () => void confirmDelete(),
  };
};
