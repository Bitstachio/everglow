import { FORWARD_MARK } from "@/components/ui/button";
import { type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";

/*
 * Shared parts of the lab's paper: the invite, the ticket and the lab card.
 * Paper is the only light surface, and it always lies on the dark ground.
 */

type PaperProps = {
  children: ReactNode;
  /** Lay the paper slightly askew, like an object on a table. Default: left. */
  tilt?: "left" | "slight" | "right" | false;
  className?: string;
};

const TILT_CLASSES = { left: "-rotate-2", slight: "-rotate-1", right: "rotate-1" } as const;

export const Paper = ({ children, tilt = "left", className = "" }: PaperProps) => (
  <View
    className={["rounded-paper bg-paper px-5 pb-5 pt-5 shadow-paper", tilt ? TILT_CLASSES[tilt] : "", className]
      .filter(Boolean)
      .join(" ")}
  >
    {children}
  </View>
);

/** The printed head of a paper: what it is on the left, its number on the right, a rule beneath. */
export const PaperHead = ({ title, number }: { title: string; number?: string }) => (
  <View className="flex-row items-baseline justify-between border-b-2 border-paper-ink pb-2">
    <Text className="font-mono-semibold text-edge-print uppercase text-paper-ink">{title}</Text>
    {number ? <Text className="font-mono text-edge-print uppercase text-paper-ink-2">{number}</Text> : null}
  </View>
);

/** A printed label with a value filled in by hand, on a ruled line. */
export const PaperField = ({ label, value }: { label: string; value?: ReactNode }) => (
  <View className="flex-row items-baseline gap-3 border-b border-paper-rule pb-1 pt-2.5">
    <Text className="w-19 font-mono text-edge-print uppercase text-paper-ink-2">{label}</Text>
    <Text className="flex-1 font-hand text-filled-in text-ink-blue" numberOfLines={1}>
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
 * ink. For the one thing a paper lets you do, such as the invite's Share link.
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
  /** A secondary action under the main one, such as Reset under Share: in the paper's second ink. */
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
