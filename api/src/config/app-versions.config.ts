import { registerAs } from "@nestjs/config";

const STORE_HOSTS = { IOS: "apps.apple.com", ANDROID: "play.google.com" } as const;

const isStoreLink = (value: string, host: string): boolean => {
  const url = URL.parse(value);
  return url?.protocol === "https:" && url.host === host;
};

/**
 * One phone system's limit, or null without one. Every older app is locked out by it, so a version written wrongly,
 * or one with no link to the new app, refuses to boot.
 */
const readMinimum = (platform: keyof typeof STORE_HOSTS) => {
  const minimumVersion = process.env[`${platform}_MINIMUM_VERSION`]?.trim();
  const storeUrl = process.env[`${platform}_STORE_URL`]?.trim();
  if (storeUrl && !isStoreLink(storeUrl, STORE_HOSTS[platform])) {
    throw new Error(`Invalid API env: ${platform}_STORE_URL must be a link on https://${STORE_HOSTS[platform]}`);
  }
  if (!minimumVersion) return null;
  if (!/^\d+\.\d+\.\d+$/.test(minimumVersion)) {
    throw new Error(`Invalid API env: ${platform}_MINIMUM_VERSION must be a version such as 1.2.0`);
  }
  if (!storeUrl) throw new Error(`Invalid API env: ${platform}_MINIMUM_VERSION needs ${platform}_STORE_URL`);
  return { minimumVersion, storeUrl };
};

export default registerAs("appVersions", () => ({ ios: readMinimum("IOS"), android: readMinimum("ANDROID") }));
