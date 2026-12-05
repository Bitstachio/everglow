import { Button } from "@/components/ui/button";
import { Display } from "@/components/ui/display";
import { SafeAreaView } from "@/components/ui/safe-area-view";
import { Spinner } from "@/components/ui/spinner";
import { BackButton, TopBar } from "@/components/ui/top-bar";
import i18n from "@/i18n/instance";
import { Text, View } from "react-native";

type Loading = {
  state: "loading";
  /** Spoken name for assistive tech. Defaults to `common:actions.loading`. */
  label?: string;
};

type LoadError = {
  state: "error";
  /** What failed, as a heading. Full-screen only: inline errors show just the message. */
  title?: string;
  message: string;
  retryLabel: string;
  onRetry: () => void;
  /** A retry is on its way. */
  retrying?: boolean;
  /** Full-screen only: a back button in the top bar, so a failed screen is never a dead end. */
  onBack?: () => void;
  /** Defaults to `common:actions.back`. */
  backLabel?: string;
};

type ScreenStateProps = (Loading | LoadError) & {
  /** Inside a screen that draws its own chrome, instead of filling the screen. */
  inline?: boolean;
};

const RetryButton = ({ label, onRetry, retrying }: { label: string; onRetry: () => void; retrying?: boolean }) => (
  <Button title={label} variant="ghost" fullWidth={false} className="-ml-2" isLoading={retrying} onPress={onRetry} />
);

/**
 * Loading and a failed load, the same on every screen that loads data: a
 * labelled spinner, or what went wrong with Try again. Never a native alert
 * that sends the person back.
 */
export const ScreenState = (props: ScreenStateProps) => {
  if (props.state === "loading") {
    return (
      <View
        testID="screen-state-loading"
        className={props.inline ? "items-start pt-6" : "flex-1 items-center justify-center bg-ground"}
      >
        <Spinner label={props.label} />
      </View>
    );
  }

  if (props.inline) {
    return (
      <View testID="screen-state-error" className="items-start gap-2 pt-6">
        <Text accessibilityRole="alert" className="font-sans text-body text-text-2">
          {props.message}
        </Text>
        <RetryButton label={props.retryLabel} onRetry={props.onRetry} retrying={props.retrying} />
      </View>
    );
  }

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
      <View className="gap-3 px-5 pt-4">
        {props.title ? <Display>{props.title}</Display> : null}
        <Text accessibilityRole="alert" className="font-sans text-body text-text-2">
          {props.message}
        </Text>
        <RetryButton label={props.retryLabel} onRetry={props.onRetry} retrying={props.retrying} />
      </View>
    </SafeAreaView>
  );
};
