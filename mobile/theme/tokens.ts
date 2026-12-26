/**
 * Design tokens for props NativeWind can't style — React Navigation's theme,
 * icon and spinner colors. Class-based styling reads the same values from the
 * CSS custom properties in `app/global.css`; keep the two in sync.
 *
 * The app is dark only (the contact-sheet design, docs/theme.md): one palette,
 * read directly, for example `colorTokens.text2`.
 */

export const colorTokens = {
  // Colours with no contact-sheet name: field and outline borders, the
  // leader's hover and pressed shades, and what other controls turn while pressed.
  border: "#2E2E2E",
  leaderHover: "#FFFFFF",
  leaderPressed: "#D4D4D4",
  pressed: "#2E2E2E",
  paperPressed: "#D3CABD",

  // The contact sheet's own names (design system tokens).
  ground: "#0E0E0E",
  rebate: "#050505",
  sprocket: "#262626",
  frameEmpty: "#1B1B1B",
  sheet: "#151515",
  line: "#1F1F1F",
  text: "#F4F4F4",
  text2: "#A3A3A3",
  edge: "#8A8A8A",
  leader: "#F4F4F4",
  onLeader: "#0E0E0E",
  pencil: "#FF4F6D",
  stamp: "#E11D48",
  paper: "#EEE8DF",
  paperInk: "#1A1714",
  paperInk2: "#6B645C",
  paperRule: "#1A171438",
  inkBlue: "#1D2A6B",
  viewer: "#000000",
  outline: "#FFFFFF66",
  outlineSoft: "#FFFFFF2E",
  paperFlap: "#E2DBD0",
  developer: "#7A4B22",
} as const;

export type ColorTokenName = keyof typeof colorTokens;
