import type { ColorTokenName } from "./tokens";

/**
 * Auth0 Universal Login theme derived from the app's color tokens.
 * Source of truth: `app/global.css`, mirrored in `theme/tokens.ts`.
 * See docs/credential-changes.md §4.
 *
 * Auth0's theme API is a single palette, like the app.
 */

type ColorTokens = Record<ColorTokenName, string>;

/**
 * Public Funnel Sans woff for the hosted Universal Login page.
 * Matches `font-sans` / FunnelSans-Regular in the app. Auth0 accepts one
 * font_url for the whole widget, so titles use Sans too (not Funnel Display).
 */
export const AUTH0_FUNNEL_SANS_FONT_URL =
  "https://cdn.jsdelivr.net/fontsource/fonts/funnel-sans@5.2.8/latin-400-normal.woff";

/**
 * App icon on the hosted Universal Login widget. Served from the marketing
 * site (`landing/public/everglow-icon-rounded.svg`). Auth0 recommends SVG for
 * logo_url. Override with AUTH0_BRANDING_LOGO_URL when syncing a non-production
 * tenant.
 */
export const AUTH0_BRANDING_LOGO_URL = "https://everglow.social/everglow-icon-rounded.svg";

export type Auth0UniversalLoginTheme = {
  borders: {
    button_border_radius: number;
    button_border_weight: number;
    buttons_style: "rounded";
    input_border_radius: number;
    input_border_weight: number;
    inputs_style: "rounded";
    show_widget_shadow: boolean;
    widget_border_weight: number;
    widget_corner_radius: number;
  };
  colors: {
    base_focus_color: string;
    base_hover_color: string;
    body_text: string;
    error: string;
    header: string;
    icons: string;
    input_background: string;
    input_border: string;
    input_filled_text: string;
    input_labels_placeholders: string;
    links_focused_components: string;
    primary_button: string;
    primary_button_label: string;
    secondary_button_border: string;
    secondary_button_label: string;
    success: string;
    widget_background: string;
    widget_border: string;
  };
  fonts: {
    body_text: { bold: boolean; size: number };
    buttons_text: { bold: boolean; size: number };
    font_url: string;
    input_labels: { bold: boolean; size: number };
    links: { bold: boolean; size: number };
    links_style: "normal";
    reference_text_size: number;
    subtitle: { bold: boolean; size: number };
    title: { bold: boolean; size: number };
  };
  page_background: {
    background_color: string;
    background_image_url: string;
    page_layout: "center";
  };
  widget: {
    header_text_alignment: "center";
    logo_height: number;
    logo_position: "center";
    logo_url: string;
    social_buttons_layout: "bottom";
  };
};

export type Auth0TenantBrandingColors = {
  primary: string;
  page_background: string;
};

/** Everglow voice for the hosted reset-password prompt. */
export const AUTH0_RESET_PASSWORD_COPY = {
  "reset-password": {
    title: "Choose a new password",
    description: "Enter a new password for your Everglow account.",
    buttonText: "Update password",
    passwordPlaceholder: "New password",
    "password-mismatch": "Those passwords do not match. Try again.",
  },
} as const;

/**
 * Builds a full Auth0 theme body from the app's tokens. A PATCH must include
 * every top-level section; callers should replace the default theme wholesale
 * with this payload. Pass logoUrl to override the default app icon.
 */
export const buildAuth0UniversalLoginTheme = (
  tokens: ColorTokens,
  options?: { logoUrl?: string; fontUrl?: string },
): Auth0UniversalLoginTheme => ({
  borders: {
    // Auth0 caps button/input radius at 10; app controls are 16 (rounded-2xl).
    button_border_radius: 10,
    button_border_weight: 1,
    buttons_style: "rounded",
    input_border_radius: 10,
    input_border_weight: 1,
    inputs_style: "rounded",
    show_widget_shadow: false,
    widget_border_weight: 1,
    widget_corner_radius: 16,
  },
  colors: {
    base_focus_color: tokens.accent,
    base_hover_color: tokens.accentHover,
    body_text: tokens.foreground,
    error: tokens.danger,
    header: tokens.strong,
    icons: tokens.muted,
    input_background: tokens.background,
    input_border: tokens.border,
    input_filled_text: tokens.foreground,
    input_labels_placeholders: tokens.muted,
    links_focused_components: tokens.accent,
    primary_button: tokens.accent,
    primary_button_label: tokens.accentForeground,
    secondary_button_border: tokens.border,
    secondary_button_label: tokens.foreground,
    success: tokens.success,
    widget_background: tokens.surface,
    widget_border: tokens.border,
  },
  fonts: {
    font_url: options?.fontUrl ?? AUTH0_FUNNEL_SANS_FONT_URL,
    reference_text_size: 16,
    body_text: { bold: false, size: 87.5 },
    buttons_text: { bold: true, size: 100 },
    input_labels: { bold: false, size: 100 },
    links: { bold: false, size: 87.5 },
    links_style: "normal",
    subtitle: { bold: false, size: 87.5 },
    title: { bold: true, size: 150 },
  },
  page_background: {
    background_color: tokens.background,
    background_image_url: "",
    page_layout: "center",
  },
  widget: {
    header_text_alignment: "center",
    logo_height: 52,
    logo_position: "center",
    logo_url: options?.logoUrl ?? AUTH0_BRANDING_LOGO_URL,
    social_buttons_layout: "bottom",
  },
});

export const buildAuth0TenantBrandingColors = (tokens: ColorTokens): Auth0TenantBrandingColors => ({
  primary: tokens.accent,
  page_background: tokens.background,
});
