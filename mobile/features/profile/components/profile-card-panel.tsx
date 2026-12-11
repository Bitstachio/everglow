import { Display } from "@/components/ui/display";
import { ProfileCard, type ProfileCardField } from "@/components/ui/profile-card";
import { colorTokens } from "@/theme/tokens";
import { Controller, useWatch, type UseFormReturn } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { Text, TextInput, View } from "react-native";
import type { EditUsernameValues, UsernameAvailabilityState } from "../lib/username";
import { EditUsernameForm } from "./edit-username-form";

type CardModel = {
  title: string;
  photoUri?: string;
  photoCacheKey?: string;
  fields: ProfileCardField[];
  accessibilityLabel: string;
};

type ProfileCardPanelProps = {
  card: CardModel;
  editing: "username" | null;
  opensOn: string | null;
  displayName: string;
  usernameForm: UseFormReturn<EditUsernameValues>;
  onSaveUsername: () => void;
  availability: UsernameAvailabilityState;
};

/** The You card with the username open for edit, and the controls that belong under it. */
export const ProfileCardPanel = ({
  card,
  editing,
  opensOn,
  displayName,
  usernameForm,
  onSaveUsername,
  availability,
}: ProfileCardPanelProps) => {
  const { t } = useTranslation(["you", "onboarding"]);
  const username = useWatch({ control: usernameForm.control, name: "username" }) ?? "";
  const usernameLocked = editing === "username" && Boolean(opensOn);

  const fields = card.fields.map((field) => {
    if (editing === "username" && !usernameLocked && field.id === "username") {
      return {
        ...field,
        showEdit: false,
        onEdit: undefined,
        editor: <UsernameEditor form={usernameForm} onSave={onSaveUsername} />,
      };
    }
    if (editing === "username" && field.id === "name") {
      return { ...field, value: displayName, showEdit: false, onEdit: undefined };
    }
    return field;
  });

  return (
    <View>
      <ProfileCard
        title={card.title}
        photoUri={card.photoUri}
        photoCacheKey={card.photoCacheKey}
        fields={fields}
        accessibilityLabel={card.accessibilityLabel}
      />

      {editing === "username" && usernameLocked ? (
        <View className="mt-8 px-2">
          <Display variant="slip" dim={t("username.laterTitleDim", { date: opensOn ?? "" })}>
            {t("username.laterTitle")}
          </Display>
          <Text className="mt-3 font-sans text-body text-text-2">{t("username.laterBody")}</Text>
        </View>
      ) : null}

      {editing === "username" && !usernameLocked ? (
        <View className="mt-8 min-h-64 flex-1">
          <EditUsernameForm
            username={username}
            isDirty={usernameForm.formState.isDirty}
            isSubmitting={usernameForm.formState.isSubmitting}
            availability={availability}
            fieldError={usernameForm.formState.errors.username?.message}
            error={usernameForm.formState.errors.root?.server?.message}
            onSubmit={onSaveUsername}
          />
        </View>
      ) : null}
    </View>
  );
};

const UsernameEditor = ({ form, onSave }: { form: UseFormReturn<EditUsernameValues>; onSave: () => void }) => {
  const { t } = useTranslation("you");
  return (
    <Controller
      control={form.control}
      name="username"
      render={({ field }) => (
        <View className="h-7 flex-1 flex-row items-center">
          <Text className="font-hand text-input-card text-ink-blue">@</Text>
          <TextInput
            value={field.value}
            onChangeText={(typed) => field.onChange(typed.toLowerCase())}
            onBlur={field.onBlur}
            onSubmitEditing={onSave}
            editable={!form.formState.isSubmitting}
            accessibilityLabel={t("username.fieldA11y")}
            autoFocus
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            textContentType="none"
            returnKeyType="done"
            maxLength={60}
            keyboardAppearance="dark"
            selectionColor={colorTokens.pencil}
            cursorColor={colorTokens.pencil}
            className="h-7 flex-1 p-0 font-hand text-input-card text-ink-blue"
          />
        </View>
      )}
    />
  );
};
