import type { Env } from "./env";

/** Addresses that only the developer's own computer or network answers. */
const LOCAL_HOSTS = [
  /(^|\.)(localhost|local)$/,
  /^(0|10|127)(\.\d+){3}$/,
  /^169\.254(\.\d+){2}$/,
  /^172\.(1[6-9]|2\d|3[01])(\.\d+){2}$/,
  /^192\.168(\.\d+){2}$/,
  /^\[(::1?|f[cd][\da-f]{2}:.*|fe[89ab][\da-f]:.*)\]$/,
];

const isPublicHttps = (address: string): boolean => {
  const { protocol, hostname } = new URL(address);
  const host = hostname.replace(/\.$/, "");
  return protocol === "https:" && !LOCAL_HOSTS.some((local) => local.test(host));
};

/**
 * Stops a release build whose settings are missing: lib/env.ts would fill them
 * in with what only suits development, and nobody could sign in to that app.
 */
export const assertReleaseSettings = (env: Env): void => {
  const problems = [
    ...(isPublicHttps(env.EXPO_PUBLIC_API_URL)
      ? []
      : ["EXPO_PUBLIC_API_URL has to be a public https address, not a local one"]),
    ...(["EXPO_PUBLIC_AUTH0_DOMAIN", "EXPO_PUBLIC_AUTH0_CLIENT_ID", "EXPO_PUBLIC_AUTH0_AUDIENCE"] as const)
      .filter((name) => env[name].trim() === "")
      .map((name) => `${name} is missing`),
  ];
  if (problems.length === 0) return;
  throw new Error(`A release build needs its settings in mobile/.env (see .env.example):\n- ${problems.join("\n- ")}`);
};
