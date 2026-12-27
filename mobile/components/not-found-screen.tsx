import { ScreenState } from "@/components/ui/screen-state";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";

/** An address the app has no page for. An invite link never lands here: a damaged one opens as an invite that isn't valid. */
export const NotFoundScreen = () => {
  const { t } = useTranslation("common");
  const router = useRouter();

  // The first page decides where someone belongs: their events, or signed out, the way in.
  const goHome = () => {
    if (router.canDismiss()) router.dismissAll();
    router.replace("/");
  };

  return (
    <ScreenState
      state="error"
      edge={t("notFound.edge")}
      title={t("notFound.title")}
      message={t("notFound.message")}
      retryLabel={t("notFound.home")}
      onRetry={goHome}
    />
  );
};
