import { getAvatarCacheKey } from "@/components/ui/avatar";
import { useAuth } from "@/context/auth-context";
import { formatMonthYear } from "@/lib/format-date";
import { useTranslation } from "react-i18next";

type UseProfileCardOptions = {
  /** Pencil on name. When set, the You card shows an edit control. */
  onEditName?: () => void;
  /** Pencil on username. When set, the You card shows an edit control. */
  onEditUsername?: () => void;
};

/**
 * The signed-in person's profile card: name, username and photo.
 */
export const useProfileCard = ({ onEditName, onEditUsername }: UseProfileCardOptions = {}) => {
  const { t } = useTranslation(["onboarding", "you"]);
  const { user } = useAuth();
  const details = user?.details;
  const showFieldEdits = Boolean(onEditName || onEditUsername);

  const since = user ? formatMonthYear(user.createdAt) : "";

  return {
    firstName: details?.name.trim().split(/\s+/)[0] ?? "",
    card: {
      title: t("onboarding:card.title", { since }),
      photoUri: details?.avatarUrl ?? undefined,
      photoCacheKey: user && details?.avatarUrl ? getAvatarCacheKey(user.id, details.avatarUrl) : undefined,
      fields: [
        {
          id: "name",
          label: t("onboarding:card.name"),
          value: details?.name,
          showEdit: showFieldEdits,
          onEdit: onEditName,
          editAccessibilityLabel: onEditName ? t("you:editCard.editNameA11y") : undefined,
        },
        {
          id: "username",
          label: t("onboarding:card.username"),
          value: details ? `@${details.username}` : undefined,
          showEdit: showFieldEdits,
          onEdit: onEditUsername,
          editAccessibilityLabel: onEditUsername ? t("you:username.editA11y") : undefined,
        },
      ],
      accessibilityLabel: t("onboarding:card.a11y", {
        name: details?.name ?? "",
        username: details?.username ?? "",
      }),
    },
  };
};
