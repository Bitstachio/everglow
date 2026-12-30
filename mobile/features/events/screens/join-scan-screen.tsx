import { BottomSheet } from "@/components/ui/bottom-sheet/bottom-sheet";
import { Button } from "@/components/ui/button";
import { Display } from "@/components/ui/display";
import { EdgePrint } from "@/components/ui/edge-print";
import { IconButton } from "@/components/ui/icon-button";
import { Notice } from "@/components/ui/notice";
import { SafeAreaView } from "@/components/ui/safe-area-view";
import { CloseButton, TopBar } from "@/components/ui/top-bar";
import { colorTokens } from "@/theme/tokens";
import { CameraView } from "expo-camera";
import { styled } from "nativewind";
import { Lightning } from "phosphor-react-native";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { PasteInviteDialog } from "../components/paste-invite-dialog";
import { Viewfinder } from "../components/viewfinder";
import { useJoinScanScreen } from "../hooks/use-join-scan-screen";

// NativeWind doesn't size a third-party view by itself, and without a size there is no picture.
const Camera = styled(CameraView, { className: "style" });

/**
 * Scan: the camera, dimmed, behind a viewfinder, with one line underneath
 * and a way to paste a link instead. The drawing turns the feed black and
 * white; native cameras can't, so it is only dimmed.
 */
const JoinScanScreen = () => {
  const { t } = useTranslation(["join", "common"]);
  const {
    camera,
    torch,
    pasteVisible,
    link,
    fromClipboard,
    canOpenLink,
    notAnInvite,
    notice,
    onScanned,
    onToggleTorch,
    onAllowCamera,
    onOpenSettings,
    onClose,
    onPasteInstead,
    onChangeLink,
    onOpenLink,
    onClosePaste,
    onPasteClosed,
  } = useJoinScanScreen();

  return (
    <View className="flex-1 bg-viewer">
      {camera === "on" ? (
        <Camera
          testID="join-camera"
          className="absolute inset-0"
          facing="back"
          enableTorch={torch}
          barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
          onBarcodeScanned={pasteVisible ? undefined : onScanned}
        />
      ) : null}
      <View pointerEvents="none" className="absolute inset-0 bg-viewer opacity-50" />

      <SafeAreaView edges={["top", "left", "right"]} className="flex-1">
        <TopBar
          title={t("scan.edge")}
          left={<CloseButton accessibilityLabel={t("common:actions.close")} onPress={onClose} />}
          right={
            camera === "on" ? (
              <IconButton
                accessibilityLabel={torch ? t("scan.torchOff") : t("scan.torchOn")}
                accessibilityState={{ selected: torch }}
                onPress={onToggleTorch}
              >
                <Lightning size={18} weight={torch ? "fill" : "bold"} color={colorTokens.text} />
              </IconButton>
            ) : null
          }
        />

        <View className="flex-1 justify-center px-12">
          <Viewfinder />
          {camera === "off" || camera === "blocked" ? (
            <View className="absolute inset-x-12 items-center gap-3">
              <EdgePrint tone="text">{t("scan.cameraOff")}</EdgePrint>
              <View>
                <Button
                  title={camera === "off" ? t("scan.allowCamera") : t("common:actions.openSettings")}
                  variant="ghost"
                  fullWidth={false}
                  onPress={camera === "off" ? onAllowCamera : () => void onOpenSettings()}
                />
              </View>
            </View>
          ) : null}
          {notice ? <Notice message={notice} className="bottom-5" /> : null}
        </View>

        {/* Down to the edge of the phone, or the camera shows under it. */}
        <SafeAreaView edges={["bottom"]} className="bg-viewer">
          <View className="px-5 pb-footer pt-5.5">
            <Display variant="slip">{t("scan.title")}</Display>
            <Button
              title={t("scan.pasteInstead")}
              variant="secondary"
              forward
              className="mt-5"
              onPress={() => void onPasteInstead()}
            />
          </View>
        </SafeAreaView>
      </SafeAreaView>

      <BottomSheet
        testID="paste-invite-sheet"
        visible={pasteVisible}
        onClose={onClosePaste}
        onClosed={onPasteClosed}
        kind="confirm"
        accessibilityLabel={t("paste.title")}
      >
        <PasteInviteDialog
          edge={t("paste.edge")}
          title={t("paste.title")}
          label={t("paste.label")}
          placeholder={t("paste.placeholder")}
          error={notAnInvite ? t("notAnInvite") : undefined}
          note={fromClipboard ? t("paste.fromClipboard") : undefined}
          openLabel={t("paste.open")}
          value={link}
          canOpen={canOpenLink}
          onChangeText={onChangeLink}
          onOpen={onOpenLink}
        />
      </BottomSheet>
    </View>
  );
};

export default JoinScanScreen;
