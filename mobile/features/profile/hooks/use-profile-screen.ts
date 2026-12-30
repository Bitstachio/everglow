import { useAuth } from "@/context/auth-context";
import { useUnsentPhotoCount } from "@/features/events/lib/upload-queue";
import { useNotificationsRow } from "@/features/notifications/hooks/use-notifications-row";
import { socialProvider } from "@/lib/auth0-identity";
import { CONTACT_EMAILS, openLegalPage } from "@/lib/website";
import { router } from "expo-router";
import { useTranslation } from "react-i18next";
import { useState } from "react";
import { useBlocksQuery, useMyLimitsQuery } from "../api/queries";
import { useChangePassword } from "./use-change-password";
import { useContactUs } from "./use-contact-us";
import { useProfileCard } from "./use-profile-card";
import { useProfileCardEdit } from "./use-profile-card-edit";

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
  const contactUs = useContactUs();
  const notifications = useNotificationsRow();
  const [signOutVisible, setSignOutVisible] = useState(false);
  const unsentCount = useUnsentPhotoCount();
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
    usageLabel: t("index.usage"),
    usageValue,
    // Empty until the phone has said: never wrong, not even for a moment.
    notificationsValue: notifications.isOn === undefined ? undefined : t(notifications.isOn ? "index.on" : "index.off"),
    blockedCount: blocks?.length,
    isLoading,
    isChangingPassword,
    signOutVisible,
    signOutBody: unsentCount
      ? `${t("unsent.signOut", { count: unsentCount })} ${t("signOut.bodyUnsent")}`
      : t("signOut.body"),
    onBack: () => (router.canGoBack() ? router.back() : router.replace("/events")),
    // Email and password accounts go straight to Auth0's page. Apple and Google
    // accounts have no Everglow password: the row names the provider and opens nothing.
    passwordProvider: canChangePassword
      ? undefined
      : t("index.passwordManaged", { provider: t(`providers.${socialProvider(identity?.sub) ?? "other"}`) }),
    onOpenPassword: canChangePassword ? handleChangePassword : undefined,
    onOpenUsage: () => router.navigate("/usage"),
    onOpenNotifications: notifications.onPress,
    onOpenBlocked: () => router.navigate("/blocked-people"),
    onOpenTerms: () => void openLegalPage("terms"),
    onOpenPrivacy: () => void openLegalPage("privacy"),
    onOpenChildSafety: () => void openLegalPage("childSafety"),
    contactEmail: CONTACT_EMAILS.hello,
    onContactUs: () => void contactUs(CONTACT_EMAILS.hello),
    onSignOut: () => setSignOutVisible(true),
    onCloseSignOut: () => setSignOutVisible(false),
    onConfirmSignOut: () => {
      setSignOutVisible(false);
      void logout();
    },
    onDeleteAccount: () => router.navigate("/delete-account"),
  };
};
