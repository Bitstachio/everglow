import { useIsMounted } from "@/hooks/use-is-mounted";
import { useBlocksQuery } from "@/features/profile/api/queries";
import { onAccountCleared } from "@/lib/account-cleared";
import { getErrorCode, isApiError } from "@/lib/api/errors";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Alert } from "react-native";
import { useLetBackInMutation } from "../api/mutations";
import { useRemovedPeopleQuery } from "../api/queries";
import { firstName } from "../lib/event-page";
import { inviteState, isFullOfPeople } from "../lib/invite-status";
import type { EventBanResponseDto, EventResponseDto } from "../types";

/** Longer than the gap in a double tap. */
const DOUBLE_TAP_MS = 500;

/** No organizer of this event any more, or it is gone or suspended. */
const isRefused = (error: unknown) => isApiError(error) && [403, 404].includes(error.status ?? 0);

type Attempt = { busy: true } | { error: string };

type RemovedPeopleOptions = {
  event: EventResponseDto | null;
  isOrganizer: boolean;
  showNotice: (message: string) => void;
};

/**
 * The people removed from an event, and letting them back in. For its
 * organizers, while the event can be joined: otherwise the list isn't asked
 * for and is empty. Each person has their own progress and failure, so a
 * second one can be let back in before the first is done.
 */
export const useRemovedPeople = ({ event, isOrganizer, showNotice }: RemovedPeopleOptions) => {
  const { t } = useTranslation(["event", "common"]);
  const shown = isOrganizer && event !== null && inviteState(event) === "open";
  const { data } = useRemovedPeopleQuery(event?.id, shown);
  const removed = shown ? (data ?? []) : [];
  // Someone you also blocked still can't join, so the message after it says so.
  const { data: blocks } = useBlocksQuery(removed.length > 0);
  const { mutateAsync } = useLetBackInMutation(event?.id ?? "");
  const isMounted = useIsMounted();
  const [attempts, setAttempts] = useState<Record<string, Attempt | undefined>>({});
  const running = useRef(new Set<string>());
  const toldAway = useRef(false);
  const lastTapAt = useRef(0);
  const leftSinceTap = useRef(false);

  const nameOf = (person: EventBanResponseDto) =>
    person.name ?? (person.username ? `@${person.username}` : t("people.unknown"));

  const setAttempt = (userId: string, attempt?: Attempt) =>
    setAttempts((current) => ({ ...current, [userId]: attempt }));

  /** When to try again: the API takes only so many in a minute, and says how long to wait. */
  const waitOf = (error: unknown) => {
    if (getErrorCode(error) !== "RATE_LIMIT_EXCEEDED") return null;
    const seconds = (isApiError(error) && error.retryAfterSeconds) || 60;
    return t("common:tryAgainIn.seconds", { count: seconds });
  };

  const doneKey = (userId: string) => {
    if (blocks?.some((block) => block.userId === userId)) return "people.removed.doneBlocked";
    return event && isFullOfPeople(event) ? "people.removed.doneFull" : "people.removed.done";
  };

  const onLetBackIn = async (userId: string) => {
    const person = removed.find((other) => other.userId === userId);
    if (!person || running.current.has(userId)) return;
    // When a row goes, the next one moves up under the finger: the end of a double tap isn't meant for them.
    if (leftSinceTap.current && Date.now() - lastTapAt.current < DOUBLE_TAP_MS) return;
    lastTapAt.current = Date.now();
    leftSinceTap.current = false;
    running.current.add(userId);
    setAttempt(userId, { busy: true });
    const name = firstName(nameOf(person));
    let signedOut = false;
    const stopListening = onAccountCleared(() => {
      signedOut = true;
    });
    let failure: { error: unknown } | null = null;
    try {
      await mutateAsync(userId);
    } catch (error) {
      failure = { error };
    }
    stopListening();
    running.current.delete(userId);
    if (!failure) {
      leftSinceTap.current = true;
      setAttempt(userId);
      if (isMounted()) showNotice(t(doneKey(userId), { name }));
      return;
    }
    const wait = waitOf(failure.error);
    setAttempt(userId, {
      error: wait ? t("people.removed.tooMany", { tryAgainIn: wait }) : t("people.removed.failed", { name }),
    });
    // After the page is left nothing else would say it. One message is enough, however many failed,
    // and none when it isn't theirs to try again: signed out, or no organizer any more.
    if (isMounted() || signedOut || toldAway.current || isRefused(failure.error)) return;
    toldAway.current = true;
    Alert.alert(t("people.removed.failedTitle", { name }), wait ?? t("common:actions.tryAgain"));
  };

  return {
    removedPeople: removed.map((person) => {
      const attempt = attempts[person.userId];
      return {
        userId: person.userId,
        name: nameOf(person),
        handle: person.name && person.username ? `@${person.username}` : undefined,
        busy: !!attempt && "busy" in attempt,
        error: attempt && "error" in attempt ? attempt.error : undefined,
      };
    }),
    onLetBackIn,
  };
};
