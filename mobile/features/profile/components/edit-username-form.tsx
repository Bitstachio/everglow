import { Button } from "@/components/ui/button";
import { EdgePrint } from "@/components/ui/edge-print";
import { GreasePencil } from "@/components/ui/grease-pencil";
import { normalizeUsername, type UsernameAvailabilityState } from "../lib/username";
import { useTranslation } from "react-i18next";
import { Text, View } from "react-native";

type EditUsernameFormProps = {
  username: string;
  isDirty: boolean;
  isSubmitting: boolean;
  availability: UsernameAvailabilityState;
  fieldError?: string;
  error?: string;
  onSubmit: () => void;
};

/**
 * Availability, limits and the change leader under the edit-username card.
 * The handle itself is edited on the card.
 */
export const EditUsernameForm = ({
  username,
  isDirty,
  isSubmitting,
  availability,
  fieldError,
  error,
  onSubmit,
}: EditUsernameFormProps) => {
  const { t } = useTranslation("you");
  const normalized = normalizeUsername(username);
  const changed = isDirty && availability.username === normalized;
  const isFree = changed && availability.status === "available";
  const canSave = isFree && availability.canSubmit && !isSubmitting;
  const status =
    !changed || availability.status === "idle"
      ? null
      : availability.status === "checking"
        ? { label: t("username.checking"), tone: "edge" as const }
        : availability.status === "available"
          ? { label: t("username.available"), tone: "text" as const }
          : { label: t("username.taken"), tone: "pencil" as const };
  const problem = fieldError ?? (changed && availability.status !== "available" ? availability.message : null);

  return (
    <View className="flex-1">
      <View className="px-2">
        <View accessibilityLiveRegion="polite" className="gap-1.5">
          {status ? (
            <View className="flex-row items-center gap-2">
              <EdgePrint tone={status.tone} className={status.tone === "text" ? "font-mono-semibold" : ""}>
                {status.label}
              </EdgePrint>
              {isFree ? <GreasePencil mark="tick" width={22} height={22} seed={3} drawOn /> : null}
            </View>
          ) : null}
          {problem && availability.status !== "checking" ? <EdgePrint tone="pencil">{problem}</EdgePrint> : null}
          <EdgePrint tone="text">{t("username.limit")}</EdgePrint>
        </View>
        <Text className="mt-3 font-sans text-body text-text-2">{t("username.body")}</Text>
        {error ? (
          <Text accessibilityRole="alert" className="mt-3 font-sans text-body text-pencil">
            {error}
          </Text>
        ) : null}
      </View>

      <View className="mt-auto px-0 pb-1">
        <Button
          title={t("username.change", { username: normalized })}
          mark="✓"
          onPress={onSubmit}
          isLoading={isSubmitting}
          disabled={!canSave}
        />
      </View>
    </View>
  );
};
