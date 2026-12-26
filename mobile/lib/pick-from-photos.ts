import * as ImagePicker from "expo-image-picker";
import { Platform } from "react-native";
import i18n from "@/i18n/instance";
import { createApiError } from "@/lib/api/errors";

/**
 * Opens the phone's photo picker. It answers once every picked photo is on the
 * phone, and fails as a whole when one can't be had, most often a photo that is
 * only in iCloud while the connection is bad. The error says so, for
 * `getErrorMessage`: the picker's own words are for developers.
 */
export const pickFromPhotos = async (options: ImagePicker.ImagePickerOptions) => {
  try {
    return await ImagePicker.launchImageLibraryAsync(options);
  } catch (cause) {
    const message = Platform.OS === "ios" ? "picker.failedIos" : "picker.failed";
    throw createApiError(i18n.t(message, { ns: "common" }), { cause });
  }
};
