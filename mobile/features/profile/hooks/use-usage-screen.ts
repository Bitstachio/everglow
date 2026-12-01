import { useAuth } from "@/context/auth-context";
import { formatStorageBytes } from "@/features/events/utils";
import { router } from "expo-router";
import { useTranslation } from "react-i18next";
import { useMyLimitsQuery } from "../api/queries";
import { FREE_EVENT_PLAN } from "../lib/free-plan";

/** Usage: account usage from the API, free-event terms, and a coming-soon note. */
export const useUsageScreen = () => {
  const { t } = useTranslation("you");
  const { isSuspended } = useAuth();
  const { data: limits, isLoading, isError, refetch } = useMyLimitsQuery({ enabled: !isSuspended });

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
    isError,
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
