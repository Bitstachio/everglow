import { useAuth } from "@/context/auth-context";
import { formatStorageBytes } from "@/features/events/utils";
import { router } from "expo-router";
import { useTranslation } from "react-i18next";
import { useMyLimitsQuery } from "../api/queries";
import { FREE_EVENT_PLAN } from "../lib/free-plan";

/** Plan: account usage from the API, free-event terms, and a coming-soon note. */
export const usePlanScreen = () => {
  const { t } = useTranslation("you");
  const { isSuspended } = useAuth();
  const { data: limits, isLoading, isError, refetch } = useMyLimitsQuery({ enabled: !isSuspended });

  const used = limits?.usage.activeEvents;
  const limit = limits?.limits.activeEvents ?? null;
  const isFree = limits?.plan === "FREE";

  const rows =
    limits == null
      ? []
      : [
          {
            id: "active",
            label: t("plan.limits.active"),
            value: limit == null ? t("plan.limits.activeUnlimited") : t("plan.limits.activeValue", { count: limit }),
          },
          {
            id: "members",
            label: t("plan.limits.members"),
            value: t("plan.limits.membersValue", { count: FREE_EVENT_PLAN.members }),
          },
          {
            id: "storage",
            label: t("plan.limits.storage"),
            value: formatStorageBytes(FREE_EVENT_PLAN.storageLimitBytes),
          },
        ];

  return {
    isLoading,
    isError,
    isFree,
    title: isFree ? t("plan.freeTitle") : t("plan.title"),
    usage:
      used == null
        ? null
        : {
            lead: t("plan.usage"),
            dim:
              limit == null ? t("plan.usageDimNoLimit", { count: used }) : t("plan.usageDim", { count: used, limit }),
          },
    rows,
    onRetry: () => void refetch(),
    onBack: () => (router.canGoBack() ? router.back() : router.replace("/account-settings")),
  };
};
