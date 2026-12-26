import type { CONTACT_EMAILS } from "@/lib/website";
import * as Clipboard from "expo-clipboard";
import { useTranslation } from "react-i18next";
import { Alert, Linking } from "react-native";

type ContactEmail = (typeof CONTACT_EMAILS)[keyof typeof CONTACT_EMAILS];

/** Starts an email to Everglow. A phone without a mail app gets the address copied instead. */
export const useContactUs = () => {
  const { t } = useTranslation("you");

  return async (address: ContactEmail) => {
    try {
      await Linking.openURL(`mailto:${address}`);
    } catch {
      await Clipboard.setStringAsync(address);
      Alert.alert(t("contact.noMailTitle"), t("contact.noMailBody", { address }));
    }
  };
};
