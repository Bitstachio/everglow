import { AppIcon } from "@/components/ui/app-icon";
import { EdgePrint } from "@/components/ui/edge-print";
import { Sprockets } from "@/components/ui/film-strip";
import { RetryingPhoto, type PhotoVariant } from "@/components/ui/retrying-photo";
import { colorTokens } from "@/theme/tokens";
import { ImageSquare, type Icon } from "phosphor-react-native";
import { Pressable, View } from "react-native";

type UploadRowProps = {
  uri: string;
  /** Stable identity of a server thumbnail, independent of its signed URL. */
  cacheKey?: string;
  /** The photo, shown when its server thumbnail is missing. */
  fallback?: PhotoVariant;
  /** The server thumbnail may not be written yet, so a failure is retried before `fallback`. */
  mayBeLate?: boolean;
  status: string;
  accessibilityLabel: string;
  done?: boolean;
  /** Fraction of the file sent, from 0 to 1. Omit outside an active upload. */
  progress?: number;
  actions?: { icon: Icon; accessibilityLabel: string; onPress: () => void }[];
};

/** A small square film print beside its upload status and recovery actions. */
export const UploadRow = ({
  uri,
  cacheKey,
  fallback,
  mayBeLate,
  status,
  accessibilityLabel,
  done = false,
  progress,
  actions,
}: UploadRowProps) => (
  <View className="flex-row items-center gap-4 border-b border-line py-3">
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className="h-20 w-20 shrink-0 bg-rebate p-3"
    >
      <Sprockets edge="top" count={5} />
      <View className="aspect-square w-full items-center justify-center overflow-hidden rounded-frame bg-frame-empty">
        {uri || fallback ? (
          // expo-image decodes at the 56pt frame's size (allowDownscaling), not
          // the original's, and a retry or recycled row never shows another file.
          <RetryingPhoto
            testID="upload-row-photo"
            uri={uri}
            cacheKey={cacheKey}
            fallback={fallback}
            mayBeLate={mayBeLate}
            contentFit="cover"
            allowDownscaling
            className="h-full w-full"
          />
        ) : (
          <View className="opacity-40">
            <AppIcon icon={ImageSquare} size="sm" color={colorTokens.text} />
          </View>
        )}
      </View>
      <Sprockets edge="bottom" count={5} />
    </View>
    <View className="flex-1 items-end justify-center">
      <EdgePrint
        accessibilityLabel={accessibilityLabel}
        accessibilityElementsHidden={progress !== undefined}
        importantForAccessibility={progress !== undefined ? "no-hide-descendants" : "auto"}
        tone={done ? "text" : "edge"}
        className="text-right"
      >
        {status}
      </EdgePrint>
      {progress !== undefined ? (
        <View
          accessible
          accessibilityRole="progressbar"
          accessibilityLabel={accessibilityLabel}
          accessibilityValue={{ min: 0, max: 100, now: Math.round(progress * 100) }}
          className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-outline-soft"
        >
          <View className="h-full rounded-full bg-text" style={{ width: `${progress * 100}%` }} />
        </View>
      ) : null}
      {actions?.length ? (
        <View className="flex-row justify-end gap-1">
          {actions.map((action) => (
            <Pressable
              key={action.accessibilityLabel}
              accessibilityRole="button"
              accessibilityLabel={action.accessibilityLabel}
              onPress={action.onPress}
              className="size-11 items-center justify-center active:opacity-60"
            >
              <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                <AppIcon icon={action.icon} size="sm" color={colorTokens.text} />
              </View>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  </View>
);
