import { Button } from "@/components/ui/button";
import { Display } from "@/components/ui/display";
import { EdgePrint } from "@/components/ui/edge-print";
import { FilmGrain } from "@/components/ui/film-grain";
import { SafeAreaView } from "@/components/ui/safe-area-view";
import { TopBar } from "@/components/ui/top-bar";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";

type CantConnectScreenProps = {
  /** Repeats the step that couldn't reach Everglow. */
  onRetry: () => void;
  isRetrying: boolean;
  /** The login couldn't be checked, though the phone is online: says so, and offers to sign in again. */
  onSignIn?: () => void;
};

/**
 * Can't connect: no network, the API is down, or the login can't be checked.
 * Nothing is lost; Try again repeats the last step.
 */
export const CantConnectScreen = ({ onRetry, isRetrying, onSignIn }: CantConnectScreenProps) => {
  const { t } = useTranslation(["start", "common"]);

  return (
    <SafeAreaView className="flex-1 bg-ground">
      {/* Laid out as ScreenState's failed load, with an empty top bar since there's nowhere to go back to. */}
      <TopBar />
      <View className="flex-1 justify-center pb-20">
        <View className="gap-3 px-5">
          <EdgePrint>{t(onSignIn ? "connection.signInEdge" : "connection.edge")}</EdgePrint>
          <Display dim={t("connection.titleDim")}>{t("connection.title")}</Display>
          <Text accessibilityRole="alert" className="font-sans text-body text-text-2">
            {t(onSignIn ? "common:error.signInCheck" : "connection.body")}
          </Text>
        </View>
      </View>
      <View className="gap-2 px-5 pb-2">
        <Button title={t("common:actions.retry")} onPress={onRetry} isLoading={isRetrying} />
        {onSignIn ? (
          <Button variant="ghost" title={t("common:signInCheck.signIn")} onPress={onSignIn} disabled={isRetrying} />
        ) : null}
      </View>
      <FilmGrain />
    </SafeAreaView>
  );
};
