import { Button } from "@/components/ui/button";
import { Display } from "@/components/ui/display";
import { EdgePrint } from "@/components/ui/edge-print";
import { FilmGrain } from "@/components/ui/film-grain";
import { SafeAreaView } from "@/components/ui/safe-area-view";
import { TopBar } from "@/components/ui/top-bar";
import { useIsOnline } from "@/hooks/use-is-online";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";

/**
 * What went wrong on a phone that has a network: nothing answered, Everglow
 * answered with an error, or the login couldn't be checked.
 */
export type CantConnectReason = "unreachable" | "problem" | "signIn";

type CantConnectScreenProps = {
  reason: CantConnectReason;
  /** Repeats the step that failed. */
  onRetry: () => void;
  isRetrying: boolean;
  /** Goes to the sign-in. Offered when the login can't be checked, and when Everglow has a problem. */
  onSignIn: () => void;
};

/** Can't connect: the phone is offline, or `reason`. Nothing is lost; Try again repeats the last step. */
export const CantConnectScreen = ({ reason, onRetry, isRetrying, onSignIn }: CantConnectScreenProps) => {
  const { t } = useTranslation(["start", "common"]);
  const isOnline = useIsOnline();
  const shown = isOnline ? reason : "offline";

  return (
    <SafeAreaView className="flex-1 bg-ground">
      {/* Laid out as ScreenState's failed load, with an empty top bar since there's nowhere to go back to. */}
      <TopBar />
      <View className="flex-1 justify-center pb-20">
        <View className="gap-3 px-5">
          <EdgePrint>{t(`connection.${shown}.edge`)}</EdgePrint>
          <Display dim={t(`connection.${shown}.titleDim`)}>{t(`connection.${shown}.title`)}</Display>
          <Text accessibilityRole="alert" className="font-sans text-body text-text-2">
            {t(`connection.${shown}.body`)}
          </Text>
        </View>
      </View>
      <View className="gap-2 px-5 pb-footer">
        <Button title={t("common:actions.retry")} onPress={onRetry} isLoading={isRetrying} />
        {shown === "signIn" || shown === "problem" ? (
          <Button variant="ghost" title={t(`connection.${shown}.leave`)} onPress={onSignIn} disabled={isRetrying} />
        ) : null}
      </View>
      <FilmGrain />
    </SafeAreaView>
  );
};
