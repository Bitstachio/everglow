import { useAuth } from "@/context/auth-context";
import { formatStorageBytes } from "@/features/events/utils";
import { openLegalPage } from "@/lib/website";
import { router } from "expo-router";
import { useTranslation } from "react-i18next";
import { useState } from "react";
import { useBlocksQuery, useMyLimitsQuery } from "../api/queries";
import { useChangePassword } from "./use-change-password";
import { useProfileCard } from "./use-profile-card";
import { useProfileCardEdit } from "./use-profile-card-edit";
import { FREE_EVENT_PLAN } from "../lib/free-plan";

/** 14.1 You: the lab card, and the index of everything else on the account. */
export const useProfileScreen = () => {
  const { t } = useTranslation("you");
  const { user, identity, logout, isLoading, isSuspended } = useAuth();
  const edit = useProfileCardEdit();
  const { card } = useProfileCard({
    onEditName: edit.editing ? undefined : edit.startName,
    onEditUsername: edit.editing ? undefined : edit.startUsername,
  });
  const { canChangePassword, isChangingPassword, handleChangePassword } = useChangePassword();
  const [signOutVisible, setSignOutVisible] = useState(false);
  const { data: blocks } = useBlocksQuery();
  // A suspended account can only read itself; the API refuses its limits.
  const { data: limits } = useMyLimitsQuery({ enabled: !isSuspended });

  const usageValue = limits
    ? limits.limits.activeEvents == null
      ? t("index.usageValueNoLimit", { count: limits.usage.activeEvents })
      : t("index.usageValue", { count: limits.usage.activeEvents, limit: limits.limits.activeEvents })
    : undefined;

  return {
    user,
    card,
    edit,
    email: identity?.email,
    // The plan's limits sit on the index itself: what's running, and what each event gets.
    planRows: [
      { id: "plan", label: t("index.plan"), value: usageValue },
      {
        id: "members",
        label: t("index.planMembers"),
        value: t("index.planMembersValue", { count: FREE_EVENT_PLAN.members }),
      },
      { id: "storage", label: t("index.planStorage"), value: formatStorageBytes(FREE_EVENT_PLAN.storageLimitBytes) },
    ],
    blockedCount: blocks?.length,
    isLoading,
    isChangingPassword,
    signOutVisible,
    onBack: () => (router.canGoBack() ? router.back() : router.replace("/events")),
    // Email and password accounts go straight to Auth0's page (14.6); Apple
    // and Google accounts have no Everglow password (14.7).
    onOpenPassword: canChangePassword ? handleChangePassword : () => router.push("/password"),
    onOpenBlocked: () => router.push("/blocked-people"),
    onOpenTerms: () => void openLegalPage("terms"),
    onOpenPrivacy: () => void openLegalPage("privacy"),
    onOpenChildSafety: () => void openLegalPage("childSafety"),
    onSignOut: () => setSignOutVisible(true),
    onCloseSignOut: () => setSignOutVisible(false),
    onConfirmSignOut: () => {
      setSignOutVisible(false);
      void logout();
    },
    onDeleteAccount: () => router.push("/delete-account"),
  };
};
