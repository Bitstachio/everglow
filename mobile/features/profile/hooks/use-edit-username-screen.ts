import { useAuth } from "@/context/auth-context";
import { formatDate } from "@/lib/format-date";
import { router } from "expo-router";
import { useState } from "react";
import { useEditUsernameForm } from "./use-edit-username-form";
import { useLabCard } from "./use-lab-card";

/**
 * Username on the card; rules and Change under it. When both changes in 14
 * days are used, the API says when it opens again (`usernameChangeAvailableAt`).
 */
export const useEditUsernameScreen = () => {
  const { user, refreshProfile } = useAuth();
  const { card } = useLabCard();
  const currentUsername = user?.details?.username ?? "";
  const displayName = user?.details?.name ?? "";
  const close = () => (router.canGoBack() ? router.back() : router.replace("/account-settings"));
  const { form, onSubmit, availability } = useEditUsernameForm({
    initialUsername: currentUsername,
    onSuccess: close,
    onLimited: () => {
      // The refreshed profile carries the date; the screen switches to the locked state.
      refreshProfile().catch(() => undefined);
    },
  });

  // Read once: the screen is short-lived, and a date that passes while it is open waits for the next visit.
  const [openedAt] = useState(() => Date.now());
  const availableAt = user?.details?.usernameChangeAvailableAt;
  const opensOn = availableAt && new Date(availableAt).getTime() > openedAt ? formatDate(availableAt) : null;

  return {
    form,
    onSubmit,
    availability,
    currentUsername,
    displayName,
    card,
    opensOn,
    onBack: close,
  };
};
