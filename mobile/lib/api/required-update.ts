import axios from "axios";
import { nativeApplicationVersion } from "expo-application";
import { Platform } from "react-native";
import { z } from "zod";
import { API_HOST_URL } from "@/lib/api/axios-instance";

const VERSION = /^\d+(\.\d+)*$/;

const limitSchema = z.object({
  minimumVersion: z.string().regex(VERSION),
  storeUrl: z.url({ protocol: /^https$/ }),
});

/** One entry for each phone system. Only this phone's has to make sense. */
const answerSchema = z.object({ data: z.record(z.string(), z.unknown()) });

/** Number by number: 1.10.0 is newer than 1.9.0. */
export const isOlder = (version: string, than: string): boolean => {
  const [a, b] = [version, than].map((text) => text.split(".").map(Number));
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const difference = (a[i] ?? 0) - (b[i] ?? 0);
    if (difference !== 0) return difference < 0;
  }
  return false;
};

/**
 * Asks Everglow whether this version still works. The store's link when it doesn't, null when it does. Undefined
 * without a clear answer (offline, an error, anything unexpected), so nobody is locked out by mistake. Never throws.
 *
 * It compares the version of the installed build. A development build and the web preview never ask.
 */
export const askForRequiredUpdate = async (): Promise<string | null | undefined> => {
  const platform = Platform.OS;
  if (__DEV__ || (platform !== "ios" && platform !== "android")) return null;
  if (!nativeApplicationVersion || !VERSION.test(nativeApplicationVersion)) return null;
  try {
    // Not the app's own client: that one renews the login first, and this question needs none.
    const { data } = await axios.get<unknown>(`${API_HOST_URL}/api/v2/app/minimum-versions`, { timeout: 5000 });
    const limit = limitSchema.nullable().parse(answerSchema.parse(data).data[platform]);
    return limit && isOlder(nativeApplicationVersion, limit.minimumVersion) ? limit.storeUrl : null;
  } catch {
    return undefined;
  }
};
