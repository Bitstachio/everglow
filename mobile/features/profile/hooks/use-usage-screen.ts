import { useAuth } from "@/context/auth-context";
import { useLoadFailure } from "@/hooks/use-load-failure";
import { formatStorageBytes } from "@/features/events/utils";
import { router } from "expo-router";
import { useTranslation } from "react-i18next";
import { useMyLimitsQuery } from "../api/queries";
import { FREE_EVENT_PLAN } from "../lib/free-plan";

/** Usage: account usage from the API, free-event terms, and a coming-soon note. */
export const useUsageScreen = () => {
  const { t } = useTranslation("you");
  const { isSuspended } = useAuth();
  const limitsQuery = useMyLimitsQuery({ enabled: !isSuspended });
  const { data: limits, isLoading, refetch } = limitsQuery;
  const loadFailure = useLoadFailure(limitsQuery, !!limits);

  const used = limits?.usage.activeEvents;
  const limit = limits?.limits.activeEvents ?? null;

  const rows =
    limits == null
      ? []
      : [
          {
            id: "active",
            label: t("usageScreen.limits.active"),
            value:
              limit == null
                ? t("usageScreen.limits.activeUnlimited")
                : t("usageScreen.limits.activeValue", { count: limit }),
          },
          {
            id: "members",
            label: t("usageScreen.limits.members"),
            value: t("usageScreen.limits.membersValue", { count: FREE_EVENT_PLAN.members }),
          },
          {
            id: "storage",
            label: t("usageScreen.limits.storage"),
            value: formatStorageBytes(FREE_EVENT_PLAN.storageLimitBytes),
          },
        ];

  return {
    isLoading,
    loadFailure,
    retryingLoad: limitsQuery.isFetching,
    title: t("usageScreen.title"),
    usage:
      used == null
        ? null
        : {
            lead: t("usageScreen.running"),
            dim:
              limit == null
                ? t("usageScreen.runningDimNoLimit", { count: used })
                : t("usageScreen.runningDim", { count: used, limit }),
          },
    rows,
    onRetry: () => void refetch(),
    onBack: () => (router.canGoBack() ? router.back() : router.replace("/account-settings")),
  };
};
