import { useAuth } from "@/context/auth-context";
import { useUnsentPhotoCount } from "@/features/events/lib/upload-queue";
import { router } from "expo-router";
import { useProfileCard } from "./use-profile-card";

/** 14.13 Suspended account: the lab card, and the two ways out. */
export const useAccountSuspendedScreen = () => {
  const { logout, isLoading } = useAuth();
  const { card } = useProfileCard();

  return {
    card,
    unsentCount: useUnsentPhotoCount(),
    isSigningOut: isLoading,
    onSignOut: () => void logout(),
    onDeleteAccount: () => router.navigate("/delete-account"),
  };
};
