import { Button } from "@/components/ui/button";
import { Display } from "@/components/ui/display";
import { EdgePrint } from "@/components/ui/edge-print";
import { FilmGrain } from "@/components/ui/film-grain";
import { SafeAreaView } from "@/components/ui/safe-area-view";
import { Spinner } from "@/components/ui/spinner";
import { BackButton, TopBar } from "@/components/ui/top-bar";
import i18n from "@/i18n/instance";
import { signInAgain } from "@/lib/sign-in-again";
import { Text, View } from "react-native";

type Loading = {
  state: "loading";
  /** Spoken name, and the edge print under the spinner. Defaults to `common:actions.loading`. */
  label?: string;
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
  /** The login couldn't be checked: offers Sign in again under Try again. No other failure does. */
  signInCheck?: boolean;
  onRetry: () => void;
  /** Defaults to `common:actions.retry`. */
  retryLabel?: string;
  /** A retry is on its way. */
  retrying?: boolean;
  /** Defaults to `common:actions.back`. */
  backLabel?: string;
};

type ScreenStateProps = (Loading | LoadError) & {
  /** Inside a screen that draws its own chrome, instead of filling the screen. */
  inline?: boolean;
  /** Full-screen only: a back button in the top bar, so a slow or failed screen is never a dead end. */
  onBack?: () => void;
};

/**
 * Loading and a failed load, the same on every screen that loads data: a
 * labelled spinner, or what went wrong with Try again. Never a native alert
 * that sends the person back.
 */
export const ScreenState = (props: ScreenStateProps) => {
  if (props.state === "loading") {
    const label = props.label ?? i18n.t("actions.loading", { ns: "common" });
    if (props.onBack && !props.inline) {
      return (
        <SafeAreaView className="flex-1 bg-ground">
          <TopBar
            left={<BackButton accessibilityLabel={i18n.t("actions.back", { ns: "common" })} onPress={props.onBack} />}
          />
          <ScreenState state="loading" label={label} />
        </SafeAreaView>
      );
    }
    return (
      <View
        testID="screen-state-loading"
        className={
          props.inline ? "flex-row items-center gap-3 pt-6" : "flex-1 items-center justify-center gap-4 bg-ground"
        }
      >
        <Spinner label={label} />
        <EdgePrint accessibilityElementsHidden importantForAccessibility="no">
          {label}
        </EdgePrint>
        {props.inline ? null : <FilmGrain />}
      </View>
    );
  }

  const edge = props.offline
    ? i18n.t("loadState.offlineEdge", { ns: "common" })
    : (props.edge ?? i18n.t("loadState.failedEdge", { ns: "common" }));
  const message = props.offline ? i18n.t("loadState.offlineBody", { ns: "common" }) : props.message;
  const actions = (
    <>
      <Button
        title={props.retryLabel ?? i18n.t("actions.retry", { ns: "common" })}
        variant={props.inline ? "secondary" : "primary"}
        isLoading={props.retrying}
        onPress={props.onRetry}
      />
      {props.signInCheck ? (
        <Button variant="ghost" title={i18n.t("signInCheck.signIn", { ns: "common" })} onPress={signInAgain} />
      ) : null}
    </>
  );

  if (props.inline) {
    return (
      <View testID="screen-state-error" className="gap-5 pt-6">
        <View className="gap-1.5">
          <EdgePrint tone="text">{edge}</EdgePrint>
          <Text accessibilityRole="alert" className="font-sans text-body text-text-2">
            {message}
          </Text>
        </View>
        <View className="gap-2">{actions}</View>
      </View>
    );
  }

  const title = props.offline ? i18n.t("loadState.offlineTitle", { ns: "common" }) : props.title;

  return (
    <SafeAreaView testID="screen-state-error" className="flex-1 bg-ground">
      <TopBar
        left={
          props.onBack ? (
            <BackButton
              accessibilityLabel={props.backLabel ?? i18n.t("actions.back", { ns: "common" })}
              onPress={props.onBack}
            />
          ) : undefined
        }
      />
      <View className="flex-1 justify-center pb-20">
        <View className="gap-3 px-5">
          <EdgePrint>{edge}</EdgePrint>
          {title ? <Display>{title}</Display> : null}
          <Text accessibilityRole="alert" className="font-sans text-body text-text-2">
            {message}
          </Text>
        </View>
      </View>
      <View className="gap-2 px-5 pb-2">{actions}</View>
      <FilmGrain />
    </SafeAreaView>
  );
};
