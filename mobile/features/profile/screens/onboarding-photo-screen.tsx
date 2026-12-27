import { PhotoCropModal } from "@/components/photo-crop-modal";
import { Button } from "@/components/ui/button";
import { Display } from "@/components/ui/display";
import { FilmGrain } from "@/components/ui/film-grain";
import { ProfileCard } from "@/components/ui/profile-card";
import { SafeAreaView } from "@/components/ui/safe-area-view";
import { MaxTextScale } from "@/constants/text-scale";
import { useTranslation } from "react-i18next";
import { ScrollView, Text, View } from "react-native";
import { OnboardingStepBar } from "../components/onboarding-step-bar";
import { useOnboardingPhotoScreen } from "../hooks/use-onboarding-photo-screen";

/**
 * 02.7 Your photo: the lab card filled in from the last two steps, waiting
 * for a face. Optional; Skip goes straight to the finished card. A picked
 * photo is framed in the round crop on this screen.
 */
const OnboardingPhotoScreen = () => {
  const { t } = useTranslation(["onboarding", "common"]);
  const { card, takePhoto, chooseFromLibrary, skip, crop } = useOnboardingPhotoScreen();

  return (
    <SafeAreaView className="flex-1 bg-ground">
      <OnboardingStepBar
        label={t("step", { step: 2, total: 2 })}
        backLabel={t("common:actions.back")}
        action={
          <View>
            <Button
              title={t("photo.skip")}
              variant="ghost"
              fullWidth={false}
              maxFontSizeMultiplier={MaxTextScale.bar}
              className="-mr-2"
              onPress={skip}
            />
          </View>
        }
      />

      <ScrollView testID="onboarding-photo-scroll" className="flex-1" contentContainerClassName="pb-6">
        <View className="px-5.5 pt-2">
          <ProfileCard {...card} />
        </View>

        <View className="px-5 pt-14">
          <Display dim={t("photo.titleDim")}>{t("photo.title")}</Display>
          <Text className="mt-3 font-sans text-body text-text-2">{t("photo.body")}</Text>
        </View>
      </ScrollView>

      <View className="gap-3 px-5 pb-footer pt-3">
        <Button title={t("common:picker.take")} onPress={takePhoto} />
        <Button title={t("common:picker.choose")} forward variant="secondary" onPress={chooseFromLibrary} />
      </View>
      <FilmGrain />
      <PhotoCropModal {...crop} shape="round" />
    </SafeAreaView>
  );
};

export default OnboardingPhotoScreen;
