import { useLoadFailure } from "@/hooks/use-load-failure";
import { useOneAtATime } from "@/hooks/use-one-at-a-time";
import { getErrorMessage } from "@/lib/api/errors";
import { offerSignInAgain } from "@/lib/sign-in-again";
import { router } from "expo-router";
import { useTranslation } from "react-i18next";
import { Alert } from "react-native";
import { useUnblockMutation } from "../api/mutations";
import { useBlocksQuery } from "../api/queries";
import { initials } from "../lib/initials";

/** Longer than the gap in a double tap. */
const NEXT_UNBLOCK_MS = 500;

/** 14.8 Blocked people. Unblocking is silent and takes effect at once. */
export const useBlockedPeopleScreen = () => {
  const { t } = useTranslation("you");
  const blocksQuery = useBlocksQuery();
  const { data: blocks, isLoading, refetch } = blocksQuery;
  const loadFailure = useLoadFailure(blocksQuery, !!blocks);
  const unblock = useUnblockMutation();
  const { start, finish } = useOneAtATime();

  const people = (blocks ?? []).map((block) => ({
    userId: block.userId,
    name: block.name ?? (block.username ? `@${block.username}` : t("blocked.noProfile")),
    handle: block.name && block.username ? `@${block.username}` : undefined,
    initials: initials(block.name ?? block.username ?? ""),
  }));

  return {
    people,
    count: blocks?.length,
    isLoading,
    loadFailure,
    retryingLoad: blocksQuery.isFetching,
    onRetry: () => void refetch(),
    // The next person moves up under the finger at once, so a second quick tap must not unblock them too.
    onUnblock: (userId: string) => {
      if (!start()) return;
      setTimeout(finish, NEXT_UNBLOCK_MS);
      unblock.mutate(userId, {
        onError: (error) => {
          if (!offerSignInAgain(error)) Alert.alert(t("blocked.failedTitle"), getErrorMessage(error));
        },
      });
    },
    onBack: () => (router.canGoBack() ? router.back() : router.replace("/account-settings")),
  };
};
