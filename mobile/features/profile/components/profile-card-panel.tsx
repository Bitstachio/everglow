import { Display } from "@/components/ui/display";
import { ProfileCard, type ProfileCardField } from "@/components/ui/profile-card";
import { colorTokens } from "@/theme/tokens";
import { Controller, type UseFormReturn } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { Text, TextInput, useWindowDimensions, View } from "react-native";
import type { EditUsernameValues, UsernameView } from "../lib/username";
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
  username: string;
  usernameView: UsernameView;
  onLeaveUsername: () => void;
  saveError?: string;
  onSaveUsername: () => void;
};

/** The You card with the username open for edit, and what belongs under it. */
export const ProfileCardPanel = ({
  card,
  editing,
  opensOn,
  displayName,
  usernameForm,
  username,
  usernameView,
  onLeaveUsername,
  saveError,
  onSaveUsername,
}: ProfileCardPanelProps) => {
  const { t } = useTranslation("you");
  const usernameLocked = editing === "username" && Boolean(opensOn);

  const fields = card.fields.map((field) => {
    if (editing === "username" && !usernameLocked && field.id === "username") {
      return {
        ...field,
        showEdit: false,
        onEdit: undefined,
        editor: <UsernameEditor form={usernameForm} onLeave={onLeaveUsername} onSave={onSaveUsername} />,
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

      {/* The card sits a hair inside the page's edge; the text under it sits on it. */}
      {editing === "username" && usernameLocked ? (
        <View className="-mx-0.5 mt-8">
          <Display variant="slip" dim={t("username.laterTitleDim", { date: opensOn ?? "" })}>
            {t("username.laterTitle")}
          </Display>
          <Text className="mt-3 font-sans text-body text-text-2">{t("username.laterBody")}</Text>
        </View>
      ) : null}

      {editing === "username" && !usernameLocked ? (
        <View className="-mx-0.5 mt-8">
          <EditUsernameForm username={username} view={usernameView} error={saveError} />
        </View>
      ) : null}
    </View>
  );
};

type UsernameEditorProps = { form: UseFormReturn<EditUsernameValues>; onLeave: () => void; onSave: () => void };

// Matches the card's h-7 height (24.5pt on a phone, where 1rem = 14) at 1x and grows with system text size.
const USERNAME_INPUT_HEIGHT = 24.5;

const UsernameEditor = ({ form, onLeave, onSave }: UsernameEditorProps) => {
  const { t } = useTranslation("you");
  const { fontScale } = useWindowDimensions();
  const inputHeight = USERNAME_INPUT_HEIGHT * Math.max(1, fontScale);
  return (
    <Controller
      control={form.control}
      name="username"
      render={({ field }) => (
        <View className="flex-1 flex-row items-center" style={{ height: inputHeight }}>
          <Text className="font-hand text-input-card text-ink-blue" style={{ includeFontPadding: false }}>
            @
          </Text>
          <TextInput
            value={field.value}
            // Ignored while it saves. Turning the field off instead would close the keyboard.
            onChangeText={(typed) => {
              if (!form.formState.isSubmitting) field.onChange(typed.toLowerCase());
            }}
            onBlur={() => {
              field.onBlur();
              onLeave();
            }}
            onSubmitEditing={onSave}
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
            className="flex-1 p-0 font-hand text-input-card text-ink-blue"
            style={{ height: inputHeight, includeFontPadding: false, textAlignVertical: "center" }}
          />
        </View>
      )}
    />
  );
};
