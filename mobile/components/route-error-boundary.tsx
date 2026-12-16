import { ScreenState } from "@/components/ui/screen-state";
import i18n from "@/i18n/instance";
import { type ErrorBoundaryProps, useRouter } from "expo-router";
import { useEffect } from "react";

const reportRouteError = (error: Error) => {
  console.error(error);
};

type RouteErrorFallbackProps = ErrorBoundaryProps & {
  title: string;
  onBack?: () => void;
};

/**
 * A render crash, in the same place as a failed load. The thrown message stays
 * off the screen; it is only written to the device log.
 */
const RouteErrorFallback = ({ error, retry, title, onBack }: RouteErrorFallbackProps) => {
  useEffect(() => {
    reportRouteError(error);
  }, [error]);

  return (
    <ScreenState
      state="error"
      edge={i18n.t("crash.edge", { ns: "common" })}
      title={title}
      message={i18n.t("error.generic", { ns: "common" })}
      onRetry={() => {
        void retry();
      }}
      onBack={onBack}
    />
  );
};

/** A screen threw while rendering. The stack is still mounted, so Back can leave it. */
export const ScreenErrorBoundary = ({ error, retry }: ErrorBoundaryProps) => {
  const router = useRouter();

  return (
    <RouteErrorFallback
      error={error}
      retry={retry}
      title={i18n.t("crash.screenTitle", { ns: "common" })}
      onBack={router.canGoBack() ? () => router.back() : undefined}
    />
  );
};

/** The root layout threw. The navigator is gone, so Try again is the only way on. */
export const RootErrorBoundary = ({ error, retry }: ErrorBoundaryProps) => (
  <RouteErrorFallback error={error} retry={retry} title={i18n.t("crash.rootTitle", { ns: "common" })} />
);
