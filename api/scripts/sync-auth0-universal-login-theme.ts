/**
 * Applies the Everglow Universal Login theme (and reset-password copy) to the
 * Auth0 tenant configured by AUTH0_DOMAIN + management credentials.
 *
 * Usage (from api/):
 *   pnpm run auth0:sync-theme
 *
 * Requires: AUTH0_DOMAIN, AUTH0_MANAGEMENT_CLIENT_ID, AUTH0_MANAGEMENT_CLIENT_SECRET
 * Optional: AUTH0_BRANDING_LOGO_URL (defaults to the everglow.social app icon
 * exported as AUTH0_BRANDING_LOGO_URL from mobile/theme/auth0-universal-login.ts).
 *
 * Idempotent: GET default theme → if missing (404), POST create; else PATCH →
 * tenant branding colors + logo + merge custom text for reset-password. A
 * brand-new tenant has no materialized theme until one is created (Auth0
 * returns 404 from GET /branding/themes/default until then).
 *
 * Does not enable Classic password reset. If the tenant still has
 * change_password.enabled, the theme will not paint the reset page — fix that
 * in the Auth0 dashboard (see docs/credential-changes.md §4.2).
 */

import { ManagementClient, ManagementError } from "auth0";
import { colorTokens } from "../../mobile/theme/tokens";
import {
  AUTH0_BRANDING_LOGO_URL,
  AUTH0_RESET_PASSWORD_COPY,
  buildAuth0TenantBrandingColors,
  buildAuth0UniversalLoginTheme,
} from "../../mobile/theme/auth0-universal-login";

const requireEnv = (name: string): string => {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
};

const isThemeMissing = (error: unknown): boolean =>
  error instanceof ManagementError && error.statusCode === 404;

async function main(): Promise<void> {
  const domain = requireEnv("AUTH0_DOMAIN");
  const clientId = requireEnv("AUTH0_MANAGEMENT_CLIENT_ID");
  const clientSecret = requireEnv("AUTH0_MANAGEMENT_CLIENT_SECRET");
  const logoUrl = process.env.AUTH0_BRANDING_LOGO_URL?.trim() || AUTH0_BRANDING_LOGO_URL;

  const client = new ManagementClient({ domain, clientId, clientSecret });

  let existingThemeId: string | undefined;
  try {
    const current = await client.branding.themes.getDefault();
    existingThemeId = current.themeId;
  } catch (error) {
    if (!isThemeMissing(error)) throw error;
  }

  const theme = buildAuth0UniversalLoginTheme(colorTokens, { logoUrl });

  if (existingThemeId) {
    await client.branding.themes.update(existingThemeId, theme);
    console.log(`Updated Universal Login theme ${existingThemeId}`);
  } else {
    const created = await client.branding.themes.create({
      ...theme,
      displayName: "Everglow",
    });
    console.log(`Created Universal Login theme ${created.themeId}`);
  }

  const brandingColors = buildAuth0TenantBrandingColors(colorTokens);
  await client.branding.update({
    logo_url: logoUrl,
    colors: {
      primary: brandingColors.primary,
      page_background: brandingColors.page_background,
    },
  });
  console.log(`Updated tenant branding colors and logo (${logoUrl})`);

  const prompt = "reset-password" as const;
  const language = "en" as const;
  const existingText = (await client.prompts.customText.get(prompt, language)) ?? {};
  await client.prompts.customText.set(prompt, language, {
    ...existingText,
    ...AUTH0_RESET_PASSWORD_COPY,
  });
  console.log("Merged reset-password custom text");
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
