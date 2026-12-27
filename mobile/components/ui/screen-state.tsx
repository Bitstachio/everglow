import { Button } from "@/components/ui/button";
import { Display } from "@/components/ui/display";
import { EdgePrint } from "@/components/ui/edge-print";
import { FilmGrain } from "@/components/ui/film-grain";
import { SafeAreaView } from "@/components/ui/safe-area-view";
import { Spinner } from "@/components/ui/spinner";
import { BackButton, CloseButton, TopBar } from "@/components/ui/top-bar";
import i18n from "@/i18n/instance";
import { useEffect, useState, type ReactNode } from "react";
import { Text, View } from "react-native";

type Loading = {
  state: "loading";
  /** Spoken name, and the edge print under the spinner. Defaults to `common:actions.loading`. */
  label?: string;
  /** Full-screen only: how long the page stays plain before the spinner, for a load that is usually quick. */
  spinnerAfterMs?: number;
};

type LoadError = {
  state: "error";
  /** What failed, as a heading. Full-screen only: inline errors show just the message. */
  title?: string;
  message: string;
  /** Edge print above the message. Defaults to `common:loadState.failedEdge`. Ignored when `offline`. */
  edge?: string;
  /** No connection: says "You're offline" instead of the title and message. */
  offline?: boolean;
  /** Leave out when trying again can't help. */
  onRetry?: () => void;
  /** Defaults to `common:actions.retry`. */
  retryLabel?: string;
  /** A retry is on its way. */
  retrying?: boolean;
};

export type ScreenStateProps = (Loading | LoadError) & {
  /** Inside a screen that draws its own chrome, instead of filling the screen. */
  inline?: boolean;
  /** Full-screen only: a back button in the top bar, so a slow or failed screen is never a dead end. */
  onBack?: () => void;
  /** Defaults to `common:actions.back`, or to `common:actions.close` with `closes`. */
  backLabel?: string;
  /** The page rises over another and closes with an X: the button is that X, so it doesn't change when the page is there. */
  closes?: boolean;
};

const LeaveButton = ({
  onBack,
  backLabel,
  closes = false,
}: Pick<ScreenStateProps, "onBack" | "backLabel" | "closes">) => {
  if (!onBack) return null;
  const label = backLabel ?? i18n.t(closes ? "actions.close" : "actions.back", { ns: "common" });
  return closes ? (
    <CloseButton accessibilityLabel={label} onPress={onBack} />
  ) : (
    <BackButton accessibilityLabel={label} onPress={onBack} />
  );
};

/** Its children, once `ms` have passed. */
const After = ({ ms, children }: { ms: number; children: ReactNode }) => {
  const [due, setDue] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setDue(true), ms);
    return () => clearTimeout(timer);
  }, [ms]);
  return due ? children : null;
};

/**
 * Loading and a failed load, the same on every screen that loads data: a
 * labelled spinner, or what went wrong with Try again. Never a native alert
 * that sends the person back.
 */
export const ScreenState = (props: ScreenStateProps) => {
  if (props.state === "loading") {
    const label = props.label ?? i18n.t("actions.loading", { ns: "common" });
    const spinner = (
      <>
        <Spinner label={label} />
        <EdgePrint accessibilityElementsHidden importantForAccessibility="no">
          {label}
        </EdgePrint>
      </>
    );
    if (props.inline) {
      return (
        <View testID="screen-state-loading" className="flex-row items-center gap-3 pt-6">
          {spinner}
        </View>
      );
    }
    return (
      <SafeAreaView testID="screen-state-loading" className="flex-1 bg-ground">
        {/* First, as in a failed load: it stays the same button when loading fails, so a tap then still counts. */}
        {props.onBack ? <TopBar left={<LeaveButton {...props} />} /> : null}
        {/* Over the whole page, so the spinner is in its middle with or without the bar. */}
        <View pointerEvents="none" className="absolute inset-0 items-center justify-center gap-4">
          {props.spinnerAfterMs ? <After ms={props.spinnerAfterMs}>{spinner}</After> : spinner}
        </View>
        <FilmGrain />
      </SafeAreaView>
    );
  }

  const edge = props.offline
    ? i18n.t("loadState.offlineEdge", { ns: "common" })
    : (props.edge ?? i18n.t("loadState.failedEdge", { ns: "common" }));
  const message = props.offline ? i18n.t("loadState.offlineBody", { ns: "common" }) : props.message;
  const retry = props.onRetry ? (
    <Button
      title={props.retryLabel ?? i18n.t("actions.retry", { ns: "common" })}
      variant={props.inline ? "secondary" : "primary"}
      isLoading={props.retrying}
      onPress={props.onRetry}
    />
  ) : null;

  if (props.inline) {
    return (
      <View testID="screen-state-error" className="gap-5 pt-6">
        <View className="gap-1.5">
          <EdgePrint tone="text">{edge}</EdgePrint>
          <Text accessibilityRole="alert" className="font-sans text-body text-text-2">
            {message}
          </Text>
        </View>
        {retry}
      </View>
    );
  }

  const title = props.offline ? i18n.t("loadState.offlineTitle", { ns: "common" }) : props.title;

  return (
    <SafeAreaView testID="screen-state-error" className="flex-1 bg-ground">
      <TopBar left={props.onBack ? <LeaveButton {...props} /> : undefined} />
      <View className="flex-1 justify-center pb-20">
        <View className="gap-3 px-5">
          <EdgePrint>{edge}</EdgePrint>
          {title ? <Display>{title}</Display> : null}
          <Text accessibilityRole="alert" className="font-sans text-body text-text-2">
            {message}
          </Text>
        </View>
      </View>
      {retry ? <View className="px-5 pb-footer">{retry}</View> : null}
      <FilmGrain />
    </SafeAreaView>
  );
};
