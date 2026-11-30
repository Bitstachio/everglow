import { AppIcon } from "@/components/ui/app-icon";
import { colorTokens } from "@/theme/tokens";
import { Camera, PencilSimple } from "phosphor-react-native";
import { type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { Paper, PaperHead } from "./lab-paper";
import { Monochrome } from "./monochrome";
import { Photo } from "./photo";
import { Spinner } from "./spinner";

export type LabCardField = {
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

type LabCardProps = {
  /** The printed head, for example "Lab card · since Oct 2026". */
  title: string;
  /** The person's photo, shown in black and white. Without one, a camera marks the empty spot. */
  photoUri?: string;
  /** Cache key for the presigned `photoUri`, which changes on every fetch (`getAvatarCacheKey`). */
  photoCacheKey?: string;
  /** Spoken name while a new photo is being saved in the photo spot. */
  photoBusyLabel?: string;
  /** Name, username, and any other printed labels with values in hand. */
  fields: LabCardField[];
  accessibilityLabel: string;
};

/** Your account, as a lab card: photo on the left, details filled in by hand below printed labels. */
export const LabCard = ({
  title,
  photoUri,
  photoCacheKey,
  photoBusyLabel,
  fields,
  accessibilityLabel,
}: LabCardProps) => {
  const hasControls = fields.some((field) => field.editor || (field.showEdit && field.onEdit));

  return (
    <View accessible={!hasControls} accessibilityLabel={hasControls ? undefined : accessibilityLabel}>
      <Paper tilt={false}>
        <View className="flex-row gap-3.5">
          <View className="h-28 w-23 items-center justify-center overflow-hidden rounded-frame bg-paper-flap">
            {photoBusyLabel ? (
              <Spinner label={photoBusyLabel} />
            ) : photoUri ? (
              // Black and white on the card; photos on rolls stay in colour.
              <Monochrome className="h-full w-full">
                <Photo
                  testID="lab-card-photo"
                  source={{ uri: photoUri, cacheKey: photoCacheKey }}
                  contentFit="cover"
                  className="h-full w-full"
                />
              </Monochrome>
            ) : (
              <Camera size={22} color={colorTokens.paperInk2} />
            )}
          </View>
          <View className="flex-1">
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
