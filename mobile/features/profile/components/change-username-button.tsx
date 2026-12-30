import { Button } from "@/components/ui/button";
import { useTranslation } from "react-i18next";
import type { UsernameAvailabilityState } from "../lib/username";

type ChangeUsernameButtonProps = {
  /** As it is saved, not as it was typed. */
  username: string;
  isChanged: boolean;
  isSubmitting: boolean;
  availability: UsernameAvailabilityState;
  onSubmit: () => void;
};

/** Names the username it changes to, and waits until that one is known to be free. */
export const ChangeUsernameButton = ({
  username,
  isChanged,
  isSubmitting,
  availability,
  onSubmit,
}: ChangeUsernameButtonProps) => {
  const { t } = useTranslation("you");
  const isFree = isChanged && availability.username === username && availability.status === "available";

  return (
    <Button
      title={t("username.change", { username })}
      onPress={onSubmit}
      isLoading={isSubmitting}
      disabled={!isFree || !availability.canSubmit || isSubmitting}
    />
  );
};
