import { Button } from "@/components/ui/button";
import { EdgePrint } from "@/components/ui/edge-print";
import { DialogCard } from "@/components/ui/dialog-card";
import { RuledInput } from "@/components/ui/ruled-input";
import { Text } from "react-native";

type PasteInviteDialogProps = {
  edge: string;
  title: string;
  label: string;
  placeholder: string;
  /** "Found on your clipboard", when the link came from there. */
  note?: string;
  /** Why it can't be opened: there is no invite in what was pasted. */
  error?: string;
  openLabel: string;
  value: string;
  canOpen: boolean;
  onChangeText: (value: string) => void;
  onOpen: () => void;
};

/**
 * Paste a link: a slip with one link on a ruled line, in Funnel Display
 * with a pencil caret. Put it in a `BottomSheet` with `kind="confirm"`.
 */
export const PasteInviteDialog = ({
  edge,
  title,
  label,
  placeholder,
  note,
  error,
  openLabel,
  value,
  canOpen,
  onChangeText,
  onOpen,
}: PasteInviteDialogProps) => (
  // Its button stays under the field, close to the keyboard.
  <DialogCard edge={edge} title={title} actions={null}>
    <RuledInput
      size="link"
      value={value}
      onChangeText={onChangeText}
      onSubmitEditing={canOpen ? onOpen : undefined}
      accessibilityLabel={label}
      placeholder={placeholder}
      autoCapitalize="none"
      autoCorrect={false}
      keyboardType="url"
      returnKeyType="go"
    />
    {note ? <EdgePrint className="mb-2">{note}</EdgePrint> : null}
    {error ? (
      <Text accessibilityRole="alert" className="mb-2 font-sans text-body text-pencil">
        {error}
      </Text>
    ) : null}
    <Button title={openLabel} forward onPress={onOpen} disabled={!canOpen} />
  </DialogCard>
);
