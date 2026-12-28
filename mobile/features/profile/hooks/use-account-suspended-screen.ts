import { useAuth } from "@/context/auth-context";
import { useUnsentPhotoCount } from "@/features/events/lib/upload-queue";
import { CONTACT_EMAILS } from "@/lib/website";
import { router } from "expo-router";
import { useContactUs } from "./use-contact-us";
import { useProfileCard } from "./use-profile-card";

/** 14.13 Suspended account: the lab card, where to write, and the two ways out. */
export const useAccountSuspendedScreen = () => {
  const { logout, isLoading } = useAuth();
  const { card } = useProfileCard();
  const contactUs = useContactUs();

  return {
    card,
    unsentCount: useUnsentPhotoCount(),
    isSigningOut: isLoading,
    contactEmail: CONTACT_EMAILS.safety,
    onContactUs: () => void contactUs(CONTACT_EMAILS.safety),
    onSignOut: () => void logout(),
    onDeleteAccount: () => router.navigate("/delete-account"),
  };
};
