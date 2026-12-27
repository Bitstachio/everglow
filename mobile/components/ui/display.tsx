import { MaxTextScale } from "@/constants/text-scale";
import { type ReactNode } from "react";
import { Text, type TextProps } from "react-native";

type DisplayVariant = "event" | "screen" | "slip" | "roll";

type DisplayProps = Omit<TextProps, "children"> & {
  children: ReactNode;
  /** Event title over a cover, screen title, a smaller statement such as "You can change it / again on 27 Oct.", or a roll's name on Home. Default: screen. */
  variant?: DisplayVariant;
  /** A second line in the secondary text colour, as in "Both rolls / are in use." */
  dim?: ReactNode;
  /** Surface the title sits on. `paper` prints it, and its dim line, in ink. Default: ground. */
  tone?: "ground" | "paper";
  className?: string;
};

const TONE_CLASSES = {
  ground: { title: "text-text", dim: "text-text-2" },
  paper: { title: "text-paper-ink", dim: "text-paper-ink-2" },
} as const;

const VARIANT_CLASSES: Record<DisplayVariant, string> = {
  event: "text-title-event",
  screen: "text-title-screen",
  slip: "text-title-slip",
  roll: "text-title-roll",
};

/** Names and titles in Funnel Display. Screen titles are headers for assistive tech. */
export const Display = ({
  children,
  variant = "screen",
  dim,
  tone = "ground",
  className = "",
  ...props
}: DisplayProps) => (
  <Text
    accessibilityRole={variant === "roll" ? undefined : "header"}
    className={`font-display ${TONE_CLASSES[tone].title} ${VARIANT_CLASSES[variant]} ${className}`.trim()}
    {...props}
  >
    {children}
    {dim ? (
      <Text className={TONE_CLASSES[tone].dim}>
        {`\n`}
        {dim}
      </Text>
    ) : null}
  </Text>
);

/** The name alone, in the header. No mark beside it. `paper` prints it in ink. */
export const Wordmark = ({ tone = "ground" }: Pick<DisplayProps, "tone">) => (
  <Text
    accessibilityRole="header"
    maxFontSizeMultiplier={MaxTextScale.bar}
    className={`font-display text-wordmark ${TONE_CLASSES[tone].title}`}
  >
    Everglow
  </Text>
);
