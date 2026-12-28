import { Button } from "@/components/ui/button";
import { useTranslation } from "react-i18next";
import { normalizeUsername, type UsernameAvailabilityState } from "../lib/username";

type ChangeUsernameButtonProps = {
  username: string;
  isDirty: boolean;
  isSubmitting: boolean;
  availability: UsernameAvailabilityState;
  onSubmit: () => void;
};

/** Names the username it changes to, and waits until that one is known to be free. */
export const ChangeUsernameButton = ({
  username,
  isDirty,
  isSubmitting,
  availability,
  onSubmit,
}: ChangeUsernameButtonProps) => {
  const { t } = useTranslation("you");
  const normalized = normalizeUsername(username);
  const isFree = isDirty && availability.username === normalized && availability.status === "available";

  return (
    <Button
      title={t("username.change", { username: normalized })}
      onPress={onSubmit}
      isLoading={isSubmitting}
      disabled={!isFree || !availability.canSubmit || isSubmitting}
    />
  );
};
