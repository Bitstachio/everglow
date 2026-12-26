import { Button } from "@/components/ui/button";
import { EdgePrint } from "@/components/ui/edge-print";
import { GreasePencil } from "@/components/ui/grease-pencil";
import { signInAgain } from "@/lib/sign-in-again";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";
import type { UsernameView } from "../lib/username";

type EditUsernameFormProps = {
  username: string;
  view: UsernameView;
  error?: string;
};

/**
 * What the checks say, and the rule, under the edit-username card. The handle
 * itself is edited on the card, and the button that changes it is pinned to
 * the screen.
 */
export const EditUsernameForm = ({ username, view, error }: EditUsernameFormProps) => {
  const { t } = useTranslation(["you", "onboarding", "common"]);
  const problem =
    view.kind === "taken"
      ? t("onboarding:username.takenTryAnother", { username })
      : view.kind === "rule"
        ? t("onboarding:username.ruleSentence")
        : view.kind === "notAllowed" || view.kind === "notice" || view.kind === "signInCheck"
          ? view.message
          : null;

  return (
    <View className="px-2">
      {/* Room for two lines (in points), so the text under it stays put. */}
      <View accessibilityLiveRegion="polite" className="flex-row items-start gap-2" style={{ minHeight: 28 }}>
        {problem ? (
          <EdgePrint tone="pencil" className="flex-1">
            {problem}
          </EdgePrint>
        ) : view.kind === "hint" ? (
          <EdgePrint>{view.message}</EdgePrint>
        ) : view.kind === "checking" ? (
          <EdgePrint>{t("username.checking")}</EdgePrint>
        ) : view.kind === "available" ? (
          <View className="flex-row items-center gap-2">
            <EdgePrint tone="text" className="font-mono-semibold">
              {t("username.available")}
            </EdgePrint>
            {/* Taller than the word: it reaches out of the line (in points) instead of pushing the word down. */}
            <View style={{ marginVertical: -4 }}>
              <GreasePencil mark="tick" width={22} height={22} seed={3} drawOn />
            </View>
          </View>
        ) : null}
      </View>
      {view.kind === "signInCheck" ? (
        <Button variant="ghost" title={t("common:signInCheck.signIn")} onPress={signInAgain} />
      ) : null}
      <Text className="mt-3 font-sans text-body text-text-2">{t("username.body")}</Text>
      {error ? (
        <Text accessibilityRole="alert" className="mt-3 font-sans text-body text-pencil">
          {error}
        </Text>
      ) : null}
    </View>
  );
};
