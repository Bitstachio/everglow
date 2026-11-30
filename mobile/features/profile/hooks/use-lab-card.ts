import { getAvatarCacheKey } from "@/components/ui/avatar";
import { useAuth } from "@/context/auth-context";
import { formatMonthYear } from "@/lib/format-date";
import { useTranslation } from "react-i18next";

/**
 * The signed-in person's lab card: name, username and photo.
 */
export const useLabCard = () => {
  const { t } = useTranslation("onboarding");
  const { user } = useAuth();
  const details = user?.details;

  const since = user ? formatMonthYear(user.createdAt) : "";

  return {
    firstName: details?.name.trim().split(/\s+/)[0] ?? "",
    card: {
      title: t("card.title", { since }),
      photoUri: details?.avatarUrl ?? undefined,
      photoCacheKey: user && details?.avatarUrl ? getAvatarCacheKey(user.id, details.avatarUrl) : undefined,
      fields: [
        { label: t("card.name"), value: details?.name },
        { label: t("card.signsAs"), value: details ? `@${details.username}` : undefined },
      ],
      accessibilityLabel: t("card.a11y", { name: details?.name ?? "", username: details?.username ?? "" }),
    },
  };
};
