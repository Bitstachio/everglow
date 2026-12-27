import { BottomSheet } from "@/components/ui/bottom-sheet/bottom-sheet";
import { Button } from "@/components/ui/button";
import { Display, Wordmark } from "@/components/ui/display";
import { FilmGrain } from "@/components/ui/film-grain";
import { SafeAreaView } from "@/components/ui/safe-area-view";
import { TopBar } from "@/components/ui/top-bar";
import { DialogCard } from "@/components/ui/dialog-card";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { WelcomePhotos } from "../components/welcome-photos";
import { useWelcomeScreen } from "../hooks/use-welcome-screen";

/** Welcome: the pitch and the way in — create an account or sign in. */
const WelcomeScreen = () => {
  const { t } = useTranslation(["start", "common"]);
  const {
    isLoading,
    isCreating,
    isSigningIn,
    onCreateAccount,
    onSignIn,
    showSignedOut,
    signedOutBody,
    showDeleting,
    onDismissSignedOut,
    onSignInAgain,
  } = useWelcomeScreen();

  return (
    <SafeAreaView className="flex-1 bg-ground">
      <View className="z-10">
        <TopBar left={<Wordmark />} />
      </View>

      <WelcomePhotos />

      <View className="gap-3.5 px-5 pb-footer pt-3">
        <View className="mb-2">
          <Display dim={t("welcome.titleDim")}>{t("welcome.title")}</Display>
        </View>
        <Button
          title={t("welcome.createAccount")}
          forward
          onPress={onCreateAccount}
          isLoading={isCreating}
          disabled={isLoading}
        />
        <Button
          title={t("welcome.signIn")}
          variant="secondary"
          onPress={onSignIn}
          isLoading={isSigningIn}
          disabled={isLoading}
          testID="login-submit"
        />
      </View>
      <FilmGrain />

      <BottomSheet
        visible={showSignedOut}
        onClose={onDismissSignedOut}
        kind="confirm"
        accessibilityLabel={t("signedOut.title")}
      >
        <DialogCard
          edge={t("signedOut.edge")}
          title={t("signedOut.title")}
          body={signedOutBody}
          actions={<Button title={t("signedOut.signIn")} forward onPress={onSignInAgain} />}
        />
      </BottomSheet>

      <BottomSheet
        visible={showDeleting}
        onClose={onDismissSignedOut}
        kind="confirm"
        accessibilityLabel={t("deleting.title")}
      >
        <DialogCard
          edge={t("deleting.edge")}
          title={t("deleting.title")}
          body={t("deleting.body")}
          actions={<Button title={t("common:actions.close")} variant="secondary" onPress={onDismissSignedOut} />}
        />
      </BottomSheet>
    </SafeAreaView>
  );
};

export default WelcomeScreen;
