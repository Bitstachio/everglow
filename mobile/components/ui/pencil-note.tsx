import { type ReactNode } from "react";
import { Text, type TextProps } from "react-native";

const TONE_CLASSES = {
  pencil: "text-note text-pencil",
  ink: "text-filled-in text-ink-blue",
  seal: "text-seal text-stamp",
} as const;

type PencilNoteProps = Omit<TextProps, "children"> & {
  children: ReactNode;
  /**
   * `pencil` for a note on the ground; `ink` for details written on paper;
   * `seal` for the large red words that seal an invite. Default: pencil.
   */
  tone?: keyof typeof TONE_CLASSES;
  className?: string;
};

/**
 * Handwriting in Nanum Pen Script. At most one pencil note per screen, and
 * never the only place a fact appears: the note repeats what the screen says.
 */
export const PencilNote = ({ children, tone = "pencil", className = "", ...props }: PencilNoteProps) => (
  <Text className={["font-hand", TONE_CLASSES[tone], className].filter(Boolean).join(" ")} {...props}>
    {children}
  </Text>
);
