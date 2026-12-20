import { Button } from "@/components/ui/button";
import { EdgePrint } from "@/components/ui/edge-print";
import { DialogCard } from "@/components/ui/dialog-card";
import { RuledInput } from "@/components/ui/ruled-input";

type PasteInviteDialogProps = {
  edge: string;
  title: string;
  label: string;
  placeholder: string;
  /** "Found on your clipboard", when the link came from there. */
  note?: string;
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
  openLabel,
  value,
  canOpen,
  onChangeText,
  onOpen,
}: PasteInviteDialogProps) => (
  <DialogCard edge={edge} title={title}>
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
    <Button title={openLabel} forward onPress={onOpen} disabled={!canOpen} />
  </DialogCard>
);
