import { useFocusedFieldInView } from "@/hooks/use-focused-field-in-view";
import { type ReactNode } from "react";
import { KeyboardAvoidingView, ScrollView } from "react-native";

type FormColumnProps = {
  children: ReactNode;
  /** The main button, pinned under the fields and above the keyboard. Without one the column only scrolls. */
  footer?: ReactNode;
  /** Padding and gaps of the scrolling part. */
  contentClassName?: string;
};

/**
 * The body of a screen with fields: they scroll, and the main button stays
 * under them, above the keyboard. The field being typed in is brought into
 * view when the keyboard opens or the field grows. Put it under the top bar,
 * as a direct child of the screen.
 */
export const FormColumn = ({ children, footer, contentClassName }: FormColumnProps) => {
  const inView = useFocusedFieldInView();

  return (
    // Padding on Android too: with "height" the button stays under the keyboard.
    <KeyboardAvoidingView className="flex-1" behavior="padding" enabled={Boolean(footer)}>
      <ScrollView
        {...inView}
        className="flex-1"
        contentContainerClassName={contentClassName}
        keyboardShouldPersistTaps="handled"
      >
        {children}
      </ScrollView>
      {footer}
    </KeyboardAvoidingView>
  );
};
