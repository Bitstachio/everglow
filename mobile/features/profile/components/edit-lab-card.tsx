import { Paper, PaperHead } from "@/components/ui/lab-paper";
import { Monochrome } from "@/components/ui/monochrome";
import { Photo } from "@/components/ui/photo";
import { Spinner } from "@/components/ui/spinner";
import { colorTokens } from "@/theme/tokens";
import { Camera } from "phosphor-react-native";
import { Text, TextInput, View, type TextInputProps } from "react-native";

type EditLabCardShared = {
  title: string;
  photoUri?: string;
  photoCacheKey?: string;
  nameLabel: string;
  usernameLabel: string;
};

type EditNameProps = EditLabCardShared &
  Pick<TextInputProps, "value" | "onChangeText" | "onBlur" | "onSubmitEditing" | "editable"> & {
    mode: "name";
    isUpdatingPhoto: boolean;
    photoBusyLabel: string;
    namePlaceholder: string;
    nameA11y: string;
    username: string;
  };

type EditUsernameProps = EditLabCardShared &
  Pick<TextInputProps, "value" | "onChangeText" | "onBlur" | "onSubmitEditing" | "editable"> & {
    mode: "username";
    name: string;
    usernameA11y: string;
  };

type EditLabCardProps = EditNameProps | EditUsernameProps;

/**
 * The lab card open to edit one field: name (with photo) or username.
 * The other field stays printed.
 */
export const EditLabCard = (props: EditLabCardProps) => {
  const { title, photoUri, photoCacheKey, nameLabel, usernameLabel } = props;
  const photoBusy = props.mode === "name" && props.isUpdatingPhoto;

  return (
    <Paper tilt={false}>
      <View className="flex-row gap-3.5">
        <View className="h-28 w-23 items-center justify-center overflow-hidden rounded-frame bg-paper-flap">
          {photoBusy ? (
            <Spinner label={props.photoBusyLabel} />
          ) : photoUri ? (
            <Monochrome className="h-full w-full">
              <Photo source={{ uri: photoUri, cacheKey: photoCacheKey }} contentFit="cover" className="h-full w-full" />
            </Monochrome>
          ) : (
            <Camera size={22} color={colorTokens.paperInk2} />
          )}
        </View>
        <View className="flex-1">
          <PaperHead title={title} />
          <View className="mt-2 gap-1.5">
            <View>
              <Text className="font-mono text-frame-label uppercase text-paper-ink-2">{nameLabel}</Text>
              {props.mode === "name" ? (
                <TextInput
                  value={props.value}
                  onChangeText={props.onChangeText}
                  onBlur={props.onBlur}
                  onSubmitEditing={props.onSubmitEditing}
                  editable={props.editable}
                  accessibilityLabel={props.nameA11y}
                  placeholder={props.namePlaceholder}
                  placeholderTextColor={colorTokens.paperInk2}
                  autoFocus
                  autoCapitalize="words"
                  autoComplete="name"
                  returnKeyType="done"
                  maxLength={255}
                  keyboardAppearance="dark"
                  selectionColor={colorTokens.pencil}
                  cursorColor={colorTokens.pencil}
                  className="h-7 p-0 font-hand text-input-card text-ink-blue"
                />
              ) : (
                <Text numberOfLines={1} className="font-hand text-filled-in-card text-ink-blue">
                  {props.name}
                </Text>
              )}
            </View>
            <View>
              <Text className="font-mono text-frame-label uppercase text-paper-ink-2">{usernameLabel}</Text>
              {props.mode === "username" ? (
                <View className="h-7 flex-row items-center">
                  <Text className="font-hand text-input-card text-ink-blue">@</Text>
                  <TextInput
                    value={props.value}
                    onChangeText={props.onChangeText}
                    onBlur={props.onBlur}
                    onSubmitEditing={props.onSubmitEditing}
                    editable={props.editable}
                    accessibilityLabel={props.usernameA11y}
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
              ) : (
                <Text numberOfLines={1} className="font-hand text-filled-in-card text-ink-blue">
                  {props.username}
                </Text>
              )}
            </View>
          </View>
        </View>
      </View>
    </Paper>
  );
};
