import { FORWARD_MARK } from "@/components/ui/button";
import { MaxTextScale } from "@/constants/text-scale";
import { type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";

/*
 * Shared parts of the lab's paper: the invite, the ticket and the lab card.
 * Paper is the only light surface, and it always lies on the dark ground.
 */

type PaperProps = {
  children: ReactNode;
  className?: string;
};

export const Paper = ({ children, className = "" }: PaperProps) => (
  <View className={`rounded-paper bg-paper px-5 pb-5 pt-5 shadow-paper ${className}`.trim()}>{children}</View>
);

/** The printed head of a paper: what it is on the left, its number on the right, a rule beneath. */
export const PaperHead = ({ title, number }: { title: string; number?: string }) => (
  <View className="flex-row items-baseline justify-between border-b-2 border-paper-ink pb-2">
    <Text className="font-mono-semibold text-edge-print uppercase text-paper-ink">{title}</Text>
    {number ? <Text className="font-mono text-edge-print uppercase text-paper-ink-2">{number}</Text> : null}
  </View>
);

/**
 * A printed label with a value filled in by hand, on a ruled line. With `lead`
 * it's what the paper is about: large, under its label, on up to two lines.
 */
export const PaperField = ({ label, value, lead = false }: { label: string; value?: ReactNode; lead?: boolean }) => (
  <View
    className={`border-b border-paper-rule pb-1 pt-2.5 ${lead ? "flex-col gap-0.5" : "flex-row items-baseline gap-3"}`}
  >
    <Text
      maxFontSizeMultiplier={MaxTextScale.bar}
      className={`font-mono text-edge-print uppercase text-paper-ink-2 ${lead ? "" : "w-28"}`.trim()}
    >
      {label}
    </Text>
    <Text
      className={`font-hand text-ink-blue ${lead ? "text-filled-in-name" : "flex-1 text-filled-in"}`}
      numberOfLines={lead ? 2 : 1}
      maxFontSizeMultiplier={lead ? MaxTextScale.bigName : MaxTextScale.bar}
    >
      {value ?? " "}
    </Text>
  </View>
);

/** A printed square box, empty or filled. */
export const PaperBox = ({ checked }: { checked: boolean }) => (
  <View className={`size-3.5 border-2 border-paper-ink ${checked ? "bg-paper-ink" : ""}`.trim()} />
);

/**
 * An action printed on the paper, in the same mono type as the labels, in
 * ink. For an action that belongs to the paper itself, such as the invite's Reset.
 * Like `Button`, it marks only an action that goes somewhere.
 */
export const PaperButton = ({
  title,
  forward = false,
  onPress,
  disabled = false,
  quiet = false,
  accessibilityLabel,
}: {
  title: string;
  /** Goes somewhere: draw "▸" after the title. Decorative. */
  forward?: boolean;
  onPress: () => void;
  disabled?: boolean;
  /** A rarely used action, such as Reset under the invite's QR code: in the paper's second ink. */
  quiet?: boolean;
  accessibilityLabel?: string;
}) => (
  <Pressable
    accessibilityRole="button"
    accessibilityLabel={accessibilityLabel ?? title}
    accessibilityState={{ disabled }}
    disabled={disabled}
    onPress={onPress}
    hitSlop={{ top: 3, bottom: 3 }}
    className={`min-h-11 flex-row items-center gap-1.5 active:opacity-60 ${disabled ? "opacity-50" : ""}`.trim()}
  >
    <Text className={`font-mono-semibold text-edge-print uppercase ${quiet ? "text-paper-ink-2" : "text-paper-ink"}`}>
      {title}
    </Text>
    {forward ? (
      <Text
        importantForAccessibility="no"
        accessibilityElementsHidden
        className={`font-mono-semibold text-edge-print ${quiet ? "text-paper-ink-2" : "text-paper-ink"}`}
      >
        {FORWARD_MARK}
      </Text>
    ) : null}
  </Pressable>
);
