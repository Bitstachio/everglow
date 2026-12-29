import { registerAs } from "@nestjs/config";

/** The app's own page in each store. The store's front page would leave people to search for it. */
const STORES = {
  IOS: {
    example: "https://apps.apple.com/app/id1234567890",
    isAppPage: (url: URL) => url.host === "apps.apple.com" && /\/app\/(.+\/)?id\d+\/?$/.test(url.pathname),
  },
  ANDROID: {
    example: "https://play.google.com/store/apps/details?id=com.example.app",
    isAppPage: (url: URL) =>
      url.host === "play.google.com" && url.pathname === "/store/apps/details" && !!url.searchParams.get("id"),
  },
} as const;

const isAppPage = (value: string, platform: keyof typeof STORES): boolean => {
  const url = URL.parse(value);
  return url?.protocol === "https:" && STORES[platform].isAppPage(url);
};

/**
 * One phone system's limit, or null without one. Every older app is locked out by it, so a version written wrongly,
 * or one with no link to the new app, refuses to boot.
 */
const readMinimum = (platform: keyof typeof STORES) => {
  const minimumVersion = process.env[`${platform}_MINIMUM_VERSION`]?.trim();
  const storeUrl = process.env[`${platform}_STORE_URL`]?.trim();
  if (storeUrl && !isAppPage(storeUrl, platform)) {
    throw new Error(
      `Invalid API env: ${platform}_STORE_URL must be the app's page, such as ${STORES[platform].example}`,
    );
  }
  if (!minimumVersion) return null;
  if (!/^\d+\.\d+\.\d+$/.test(minimumVersion)) {
    throw new Error(`Invalid API env: ${platform}_MINIMUM_VERSION must be a version such as 1.2.0`);
  }
  if (!storeUrl) throw new Error(`Invalid API env: ${platform}_MINIMUM_VERSION needs ${platform}_STORE_URL`);
  return { minimumVersion, storeUrl };
};

export default registerAs("appVersions", () => ({ ios: readMinimum("IOS"), android: readMinimum("ANDROID") }));
