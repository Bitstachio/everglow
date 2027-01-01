import { ScreenState } from "@/components/ui/screen-state";
import { useRequiredUpdate } from "@/hooks/use-required-update";
import { NavigationBar } from "expo-navigation-bar";
import { StatusBar } from "expo-status-bar";
import { useEffect, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
// eslint-disable-next-line local/no-native-modal -- it has to stay over every page
import { BackHandler, Keyboard, Linking, Modal, Platform } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { FullWindowOverlay } from "react-native-screens";

/**
 * Over everything, an open sheet or the photo viewer too. An iPhone can't open a second modal next to one that is
 * open, so there it lies in the window itself. On Android it is a modal, whose back button closes the app.
 */
const OverEverything = ({ children }: { children: ReactNode }) =>
  Platform.OS === "ios" ? (
    <FullWindowOverlay>{children}</FullWindowOverlay>
  ) : (
    <Modal
      testID="required-update"
      visible
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={() => BackHandler.exitApp()}
    >
      {children}
    </Modal>
  );

/** "Update Everglow", the only thing a version that no longer works still shows. */
export const UpdateScreen = ({ storeUrl }: { storeUrl: string }) => {
  const { t } = useTranslation("start");

  useEffect(() => Keyboard.dismiss(), []);

  return (
    <OverEverything>
      {/* A window of its own, so it measures the notch and the home bar again. */}
      <SafeAreaProvider>
        <StatusBar style="light" />
        <NavigationBar style="light" />
        <ScreenState
          state="error"
          edge={t("update.edge")}
          title={t("update.title")}
          message={t("update.body")}
          retryLabel={t(Platform.OS === "ios" ? "update.openIos" : "update.openAndroid")}
          // Without an app or a browser for the link there is nothing better to offer.
          onRetry={() => void Linking.openURL(storeUrl).catch(() => undefined)}
        />
      </SafeAreaProvider>
    </OverEverything>
  );
};

/** Lies over the app once Everglow says that this version is too old (docs/api.md). */
export const RequiredUpdate = () => {
  const storeUrl = useRequiredUpdate();
  return storeUrl ? <UpdateScreen storeUrl={storeUrl} /> : null;
};
