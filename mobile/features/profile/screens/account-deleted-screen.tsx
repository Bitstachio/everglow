import { Button } from "@/components/ui/button";
import { Display } from "@/components/ui/display";
import { FilmGrain } from "@/components/ui/film-grain";
import { SafeAreaView } from "@/components/ui/safe-area-view";
import { Stamp } from "@/components/ui/stamp";
import { useTranslation } from "react-i18next";
import { ScrollView, Text, View } from "react-native";
import { useAccountDeletedScreen } from "../hooks/use-account-deleted-screen";

/**
 * 14.12 Deleted. The session is already cleared; signing in again with the
 * same Apple or Google account later starts a new, empty account.
 */
const AccountDeletedScreen = () => {
  const { t } = useTranslation("you");
  const { photos, showAppleNote, onStart } = useAccountDeletedScreen();

  return (
    <SafeAreaView className="flex-1 bg-ground">
      <ScrollView
        testID="account-deleted-scroll"
        className="flex-1"
        contentContainerClassName="flex-grow items-center justify-center gap-4 px-10 py-6"
      >
        <Stamp title={t("deleted.stamp")} subtitle={t("deleted.stampSub")} tone="pencil" className="mb-5" />
        <Display className="text-center" dim={t("deleted.titleDim")}>
          {t("deleted.title")}
        </Display>
        {photos ? (
          <Text className="mt-3 text-center font-sans text-body text-text-2">
            {photos === "KEEP" ? t("deleted.kept") : t("deleted.removed")}
          </Text>
        ) : null}
        {showAppleNote ? (
          <Text className="text-center font-sans text-body text-text-2">{t("deleted.apple")}</Text>
        ) : null}
      </ScrollView>
      <View className="px-5 pb-footer">
        <Button title={t("deleted.start")} variant="secondary" onPress={onStart} />
      </View>
      <FilmGrain />
    </SafeAreaView>
  );
};

export default AccountDeletedScreen;
