import { colorTokens } from "./tokens";
import {
  AUTH0_BRANDING_LOGO_URL,
  AUTH0_FUNNEL_SANS_FONT_URL,
  AUTH0_RESET_PASSWORD_COPY,
  buildAuth0TenantBrandingColors,
  buildAuth0UniversalLoginTheme,
} from "./auth0-universal-login";

describe("buildAuth0UniversalLoginTheme", () => {
  const theme = buildAuth0UniversalLoginTheme(colorTokens);

  it("maps the app tokens to Auth0 color fields from the credential-changes map", () => {
    expect(theme.colors).toMatchObject({
      input_background: colorTokens.ground,
      widget_background: colorTokens.sheet,
      header: colorTokens.text,
      body_text: colorTokens.text,
      input_filled_text: colorTokens.text,
      secondary_button_label: colorTokens.text,
      input_labels_placeholders: colorTokens.text2,
      icons: colorTokens.text2,
      primary_button: colorTokens.leader,
      base_focus_color: colorTokens.leader,
      links_focused_components: colorTokens.leader,
      base_hover_color: colorTokens.leaderHover,
      primary_button_label: colorTokens.onLeader,
      widget_border: colorTokens.border,
      input_border: colorTokens.border,
      secondary_button_border: colorTokens.border,
      error: colorTokens.pencil,
      success: colorTokens.text,
    });
  });

  it("uses Auth0's max control radius (10) and the app's 16px widget radius", () => {
    expect(theme.borders).toMatchObject({
      button_border_radius: 10,
      input_border_radius: 10,
      widget_corner_radius: 16,
      buttons_style: "rounded",
      inputs_style: "rounded",
      widget_border_weight: 1,
      input_border_weight: 1,
      show_widget_shadow: false,
    });
  });

  it("points fonts at Funnel Sans and 16px body reference size", () => {
    expect(theme.fonts.font_url).toBe(AUTH0_FUNNEL_SANS_FONT_URL);
    expect(theme.fonts.reference_text_size).toBe(16);
  });

  it("defaults the widget logo to the everglow.social app icon", () => {
    expect(theme.widget.logo_url).toBe(AUTH0_BRANDING_LOGO_URL);
  });

  it("accepts an override logo URL", () => {
    const withLogo = buildAuth0UniversalLoginTheme(colorTokens, {
      logoUrl: "https://cdn.example/logo.png",
    });
    expect(withLogo.widget.logo_url).toBe("https://cdn.example/logo.png");
  });

  it("uses the app's page background for the hosted page", () => {
    expect(theme.page_background.background_color).toBe(colorTokens.ground);
  });
});

describe("buildAuth0TenantBrandingColors", () => {
  it("sets primary and page background from the accent and background", () => {
    expect(buildAuth0TenantBrandingColors(colorTokens)).toEqual({
      primary: colorTokens.leader,
      page_background: colorTokens.ground,
    });
  });
});

describe("AUTH0_RESET_PASSWORD_COPY", () => {
  it("rewrites the reset-password prompt in Everglow voice", () => {
    expect(AUTH0_RESET_PASSWORD_COPY["reset-password"].title).toBe("Choose a new password");
    expect(AUTH0_RESET_PASSWORD_COPY["reset-password"].buttonText).toBe("Update password");
  });
});
