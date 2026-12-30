import { ArrowMark } from "@/components/ui/arrow-mark";
import { MaxTextScale } from "@/constants/text-scale";
import { colorTokens } from "@/theme/tokens";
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

/** The printed head of a paper: what it is on the left, its number on the right, or under it when both don't fit, a rule beneath. */
export const PaperHead = ({ title, number }: { title: string; number?: string }) => (
  <View className="flex-row flex-wrap items-baseline justify-between gap-x-3 border-b-2 border-paper-ink pb-2">
    <Text className="font-mono-semibold text-edge-print uppercase text-paper-ink">{title}</Text>
    {number ? <Text className="font-mono text-edge-print uppercase text-paper-ink-2">{number}</Text> : null}
  </View>
);

type PaperFieldProps = {
  label: string;
  value?: ReactNode;
  /** It's what the paper is about: large, under its label. */
  lead?: boolean;
  /** How many lines the value may take before it's cut. */
  maxLines?: number;
};

/**
 * A printed label with a value filled in by hand. A name can have letters that
 * reach far above or below the line (Å, ğ, Chinese), and a text cuts what is
 * outside its own box. So the value's box reaches over the row's padding.
 */
export const PaperField = ({ label, value, lead = false, maxLines = 2 }: PaperFieldProps) => (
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
      className={`font-hand text-ink-blue ${lead ? "-mb-0.5 -mt-2 pb-0.5 pt-2 text-filled-in-name" : "-mb-1 -mt-2.5 flex-1 pb-[1.25px] pt-2 text-filled-in"}`}
      numberOfLines={maxLines}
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
      <ArrowMark
        shape="forward"
        textClass="text-edge-print"
        color={quiet ? colorTokens.paperInk2 : colorTokens.paperInk}
      />
    ) : null}
  </Pressable>
);
