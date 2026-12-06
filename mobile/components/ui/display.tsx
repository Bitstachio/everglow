import { type ReactNode } from "react";
import { Text, type TextProps } from "react-native";

type DisplayVariant = "event" | "screen" | "slip" | "roll";

type DisplayProps = Omit<TextProps, "children"> & {
  children: ReactNode;
  /** Event title over a cover, screen title, a smaller statement such as "You can change it / again on 27 Oct.", or a roll's name on Home. Default: screen. */
  variant?: DisplayVariant;
  /**
   * A second sentence on its own line in the secondary text colour, as in
   * "No events yet. / Start one…". When one sentence runs over both lines, keep
   * it in one string and mark the dim part with `<dim>` (see `DISPLAY_TAGS`).
   */
  dim?: ReactNode;
  className?: string;
};

const VARIANT_CLASSES: Record<DisplayVariant, string> = {
  event: "text-title-event",
  screen: "text-title-screen",
  slip: "text-title-slip",
  roll: "text-title-roll",
};

/** The dim line of a two-tone title. It starts its own line. */
const Dim = ({ children }: { children?: ReactNode }) => (
  <Text className="text-text-2">
    {`\n`}
    {children}
  </Text>
);

/**
 * Tags for a two-tone title kept in one translated string, so other languages
 * can reorder the halves: `"title": "Delete your <dim>account?</dim>"` with
 * `<Display><Trans t={t} i18nKey="title" components={DISPLAY_TAGS} /></Display>`.
 */
export const DISPLAY_TAGS = { dim: <Dim /> };

/** Names and titles in Funnel Display. Screen titles are headers for assistive tech. */
export const Display = ({ children, variant = "screen", dim, className = "", ...props }: DisplayProps) => (
  <Text
    accessibilityRole={variant === "roll" ? undefined : "header"}
    className={`font-display text-text ${VARIANT_CLASSES[variant]} ${className}`.trim()}
    {...props}
  >
    {children}
    {dim ? <Dim>{dim}</Dim> : null}
  </Text>
);

/** The name alone, in the header. No mark beside it. */
export const Wordmark = ({ className = "" }: { className?: string }) => (
  <Text accessibilityRole="header" className={`font-display text-wordmark text-text ${className}`.trim()}>
    Everglow
  </Text>
);
