export const themes = ["system", "light", "dark"] as const;

export type Theme = (typeof themes)[number];

/** Holds the choice and nothing else. Without it the page follows the computer. */
export const THEME_COOKIE = "theme";

export const THEME_PATH = "/theme";

const YEAR_IN_SECONDS = 365 * 24 * 60 * 60;

/** Anyone can write anything in a cookie, so whatever isn't known is the default. */
export const readTheme = (value: string | undefined): Theme => themes.find((theme) => theme === value) ?? "system";

/** For `data-theme` on the page, which globals.css reads. */
export const themeAttribute = (theme: Theme) => (theme === "system" ? undefined : theme);

export const themeCookie = (theme: Theme, isSecure: boolean) => ({
  name: THEME_COOKIE,
  value: theme,
  path: "/",
  // Choosing System takes the cookie away again.
  maxAge: theme === "system" ? 0 : YEAR_IN_SECONDS,
  sameSite: "lax" as const,
  httpOnly: true,
  secure: isSecure,
});
