import { AppIcon } from "@/components/ui/app-icon";
import { colorTokens } from "@/theme/tokens";
import { Camera, PencilSimple } from "phosphor-react-native";
import { type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { Paper, PaperHead } from "./lab-paper";
import { Photo } from "./photo";
import { Spinner } from "./spinner";

export type ProfileCardField = {
  id?: string;
  label: string;
  value?: ReactNode;
  /** Replaces the printed value, for editing this field on the card. */
  editor?: ReactNode;
  /** Pencil beside the value. Pass `onEdit` to make it a control. */
  showEdit?: boolean;
  onEdit?: () => void;
  editAccessibilityLabel?: string;
};

type ProfileCardProps = {
  /** The printed head, for example "Profile · joined Oct 2026". */
  title: string;
  /** The person's photo. Without one, a camera marks the empty spot. */
  photoUri?: string;
  /** Cache key for the presigned `photoUri`, which changes on every fetch (`getAvatarCacheKey`). */
  photoCacheKey?: string;
  /** Spoken name while a new photo is being saved in the photo spot. */
  photoBusyLabel?: string;
  /** Makes the photo spot a control (for example, change photo on You). */
  onPressPhoto?: () => void;
  photoAccessibilityLabel?: string;
  /** Name, username, and any other printed labels with values in hand. */
  fields: ProfileCardField[];
  accessibilityLabel: string;
};

/** Your account on paper: photo on the left, details filled in by hand below printed labels. */
export const ProfileCard = ({
  title,
  photoUri,
  photoCacheKey,
  photoBusyLabel,
  onPressPhoto,
  photoAccessibilityLabel,
  fields,
  accessibilityLabel,
}: ProfileCardProps) => {
  const hasControls = Boolean(onPressPhoto) || fields.some((field) => field.editor || (field.showEdit && field.onEdit));

  const photoSpot = photoBusyLabel ? (
    <Spinner label={photoBusyLabel} />
  ) : photoUri ? (
    <Photo
      testID="profile-card-photo"
      source={{ uri: photoUri, cacheKey: photoCacheKey }}
      contentFit="cover"
      className="h-full w-full"
    />
  ) : (
    <Camera size={22} color={colorTokens.paperInk2} />
  );

  return (
    <View accessible={!hasControls} accessibilityLabel={hasControls ? undefined : accessibilityLabel}>
      <Paper tilt={false}>
        <View className="flex-row items-center gap-3.5">
          {onPressPhoto && !photoBusyLabel ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={photoAccessibilityLabel}
              onPress={onPressPhoto}
              className="h-30 w-24 items-center justify-center overflow-hidden rounded-frame bg-paper-flap active:opacity-60"
            >
              {photoSpot}
            </Pressable>
          ) : (
            <View className="h-30 w-24 items-center justify-center overflow-hidden rounded-frame bg-paper-flap">
              {photoSpot}
            </View>
          )}
          <View className="min-w-0 flex-1 justify-center">
            <PaperHead title={title} />
            <View className="mt-2 gap-1.5">
              {fields.map((field) => (
                <View key={field.id ?? field.label}>
                  <Text className="font-mono text-frame-label uppercase text-paper-ink-2">{field.label}</Text>
                  <View className="min-h-7 flex-row items-center gap-1.5">
                    {field.editor ?? (
                      <Text numberOfLines={1} className="flex-1 font-hand text-filled-in-card text-ink-blue">
                        {field.value ?? " "}
                      </Text>
                    )}
                    {field.showEdit && !field.editor ? (
                      field.onEdit ? (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={field.editAccessibilityLabel}
                          onPress={field.onEdit}
                          hitSlop={12}
                          className="active:opacity-60"
                        >
                          <AppIcon icon={PencilSimple} size="xs" color={colorTokens.paperInk2} />
                        </Pressable>
                      ) : (
                        <AppIcon icon={PencilSimple} size="xs" color={colorTokens.paperInk2} />
                      )
                    ) : null}
                  </View>
                </View>
              ))}
            </View>
          </View>
        </View>
      </Paper>
    </View>
  );
};
