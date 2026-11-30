import { Button } from "@/components/ui/button";
import { Display } from "@/components/ui/display";
import { LabCard, type LabCardField } from "@/components/ui/lab-card";
import { colorTokens } from "@/theme/tokens";
import { Controller, useWatch, type UseFormReturn } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { Text, TextInput, View } from "react-native";
import type { EditDisplayNameValues } from "../hooks/use-edit-display-name-form";
import type { ProfileCardEditMode } from "../hooks/use-profile-card-edit";
import type { EditUsernameValues, UsernameAvailabilityState } from "../lib/username";
import { EditUsernameForm } from "./edit-username-form";

type CardModel = {
  title: string;
  photoUri?: string;
  photoCacheKey?: string;
  fields: LabCardField[];
  accessibilityLabel: string;
};

type ProfileCardPanelProps = {
  card: CardModel;
  editing: ProfileCardEditMode;
  opensOn: string | null;
  displayName: string;
  nameForm: UseFormReturn<EditDisplayNameValues>;
  onSaveName: () => void;
  usernameForm: UseFormReturn<EditUsernameValues>;
  onSaveUsername: () => void;
  availability: UsernameAvailabilityState;
  hasAvatar: boolean;
  isUpdatingAvatar: boolean;
  onChangePhoto: () => void;
};

/** The You card, plus the one field open for edit and the controls that belong under it. */
export const ProfileCardPanel = ({
  card,
  editing,
  opensOn,
  displayName,
  nameForm,
  onSaveName,
  usernameForm,
  onSaveUsername,
  availability,
  hasAvatar,
  isUpdatingAvatar,
  onChangePhoto,
}: ProfileCardPanelProps) => {
  const { t } = useTranslation(["you", "onboarding"]);
  const username = useWatch({ control: usernameForm.control, name: "username" }) ?? "";
  const nameError = nameForm.formState.errors.name?.message ?? nameForm.formState.errors.root?.server?.message;
  const usernameLocked = editing === "username" && Boolean(opensOn);

  const fields = card.fields.map((field) => {
    if (editing === "name" && field.id === "name") {
      return {
        ...field,
        showEdit: false,
        onEdit: undefined,
        editor: <NameEditor form={nameForm} onSave={onSaveName} />,
      };
    }
    if (editing === "username" && !usernameLocked && field.id === "username") {
      return {
        ...field,
        showEdit: false,
        onEdit: undefined,
        editor: <UsernameEditor form={usernameForm} onSave={onSaveUsername} />,
      };
    }
    if (editing === "name" && field.id === "username") {
      return { ...field, value: field.value, showEdit: false, onEdit: undefined };
    }
    if (editing === "username" && field.id === "name") {
      return { ...field, value: displayName, showEdit: false, onEdit: undefined };
    }
    return field;
  });

  return (
    <View>
      <LabCard
        title={card.title}
        photoUri={card.photoUri}
        photoCacheKey={card.photoCacheKey}
        photoBusyLabel={editing === "name" && isUpdatingAvatar ? t("editCard.updatingPhoto") : undefined}
        fields={fields}
        accessibilityLabel={card.accessibilityLabel}
      />

      {editing === "name" ? (
        <View className="mt-8 items-start gap-2 px-2">
          <Button
            title={hasAvatar ? t("editCard.changePhoto") : t("editCard.addPhoto")}
            variant="ghost"
            fullWidth={false}
            onPress={onChangePhoto}
            disabled={isUpdatingAvatar || nameForm.formState.isSubmitting}
          />
          {nameError ? (
            <Text accessibilityRole="alert" className="font-sans text-body text-pencil">
              {nameError}
            </Text>
          ) : null}
        </View>
      ) : null}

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

const NameEditor = ({ form, onSave }: { form: UseFormReturn<EditDisplayNameValues>; onSave: () => void }) => {
  const { t } = useTranslation("you");
  return (
    <Controller
      control={form.control}
      name="name"
      render={({ field }) => (
        <TextInput
          value={field.value}
          onChangeText={field.onChange}
          onBlur={field.onBlur}
          onSubmitEditing={onSave}
          editable={!form.formState.isSubmitting}
          accessibilityLabel={t("editCard.nameA11y")}
          placeholder={t("editCard.namePlaceholder")}
          placeholderTextColor={colorTokens.paperInk2}
          autoFocus
          autoCapitalize="words"
          autoComplete="name"
          returnKeyType="done"
          maxLength={255}
          keyboardAppearance="dark"
          selectionColor={colorTokens.pencil}
          cursorColor={colorTokens.pencil}
          className="h-7 flex-1 p-0 font-hand text-input-card text-ink-blue"
        />
      )}
    />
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
