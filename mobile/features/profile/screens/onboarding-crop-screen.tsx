import { PhotoCropper } from "@/components/photo-cropper";
import { Button } from "@/components/ui/button";
import { EdgePrint } from "@/components/ui/edge-print";
import { SafeAreaView } from "@/components/ui/safe-area-view";
import { useTranslation } from "react-i18next";
import { View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { useOnboardingCropScreen } from "../hooks/use-onboarding-crop-screen";

/** 02.8 Move and scale: frame the photo in the card's circle, then Use. */
const OnboardingCropScreen = () => {
  const { t } = useTranslation(["onboarding", "common"]);
  const { uri, photo, radius, isSaving, onPlace, onCancel, onUse } = useOnboardingCropScreen();

  return (
    <GestureHandlerRootView className="flex-1 bg-viewer">
      <PhotoCropper
        uri={uri}
        photo={photo}
        window={{ width: 2 * radius, height: 2 * radius }}
        round
        onChange={onPlace}
      />
      <SafeAreaView pointerEvents="box-none" className="flex-1">
        <View className="h-14 flex-row items-center justify-between px-3">
          <View>
            <Button
              title={t("common:actions.cancel")}
              variant="ghost"
              fullWidth={false}
              onPress={onCancel}
              disabled={isSaving}
            />
          </View>
          <EdgePrint>{t("common:picker.cropTitle")}</EdgePrint>
          <View>
            <Button
              title={t("common:picker.cropUse")}
              variant="ghost"
              fullWidth={false}
              onPress={onUse}
              isLoading={isSaving}
            />
          </View>
        </View>
        <View pointerEvents="none" className="mt-auto px-5 pb-6">
          <EdgePrint className="text-center">{t("crop.hint")}</EdgePrint>
        </View>
      </SafeAreaView>
    </GestureHandlerRootView>
  );
};

export default OnboardingCropScreen;
