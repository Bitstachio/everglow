import { useAuth } from "@/context/auth-context";
import { router } from "expo-router";
import { useState } from "react";
import { useBlocksQuery } from "../api/queries";
import { useChangePassword } from "./use-change-password";
import { useLabCard } from "./use-lab-card";
import { useProfileCardEdit } from "./use-profile-card-edit";

/** 14.1 You: the lab card, and the index of everything else on the account. */
export const useProfileScreen = () => {
  const { user, identity, logout, isLoading } = useAuth();
  const edit = useProfileCardEdit();
  const { card } = useLabCard({
    onEditName: edit.editing ? undefined : edit.startName,
    onEditUsername: edit.editing ? undefined : edit.startUsername,
  });
  const { canChangePassword, isChangingPassword, handleChangePassword } = useChangePassword();
  const [signOutVisible, setSignOutVisible] = useState(false);
  const { data: blocks } = useBlocksQuery();

  return {
    user,
    card,
    edit,
    email: identity?.email,
    blockedCount: blocks?.length,
    isLoading,
    isChangingPassword,
    signOutVisible,
    onBack: () => (router.canGoBack() ? router.back() : router.replace("/events")),
    // Email and password accounts go straight to Auth0's page (14.6); Apple
    // and Google accounts have no Everglow password (14.7).
    onOpenPassword: canChangePassword ? handleChangePassword : () => router.push("/password"),
    onOpenBlocked: () => router.push("/blocked-people"),
    onOpenTerms: () => router.push("/terms-of-use"),
    onOpenPrivacy: () => router.push("/privacy-policy"),
    onSignOut: () => setSignOutVisible(true),
    onCloseSignOut: () => setSignOutVisible(false),
    onConfirmSignOut: () => {
      setSignOutVisible(false);
      void logout();
    },
    onDeleteAccount: () => router.push("/delete-account"),
  };
};
