import { AppIcon } from "@/components/ui/app-icon";
import { useHeldLink } from "@/hooks/use-held-link";
import { colorTokens } from "@/theme/tokens";
import { titleRoom } from "@/lib/title-room";
import { Image } from "expo-image";
import { Ghost } from "phosphor-react-native";
import { Text, View } from "react-native";

type AvatarSize = "caption" | "face" | "md" | "header" | "lg" | "fill";

type AvatarProps = {
  userId: string;
  name: string | null | undefined;
  /** Short-lived presigned URL; null when the user has no avatar. */
  uri: string | null | undefined;
  size?: AvatarSize;
};

// Caption portraits, faces in a row and the header are round; larger portraits are paper prints.
// A face in a row lies on near-black, so it is lighter than the rest: letters alone don't read as people.
const SIZE_CLASSES: Record<AvatarSize, { container: string; text: string }> = {
  caption: { container: "size-4 rounded-full border border-edge bg-frame-empty", text: "text-frame-label" },
  face: { container: "size-7 rounded-full bg-border", text: "text-xs" },
  md: { container: "h-10 w-10 rounded-paper bg-frame-empty", text: "text-base" },
  header: { container: "size-10 rounded-full bg-frame-empty", text: "text-lg" },
  lg: { container: "h-20 w-20 rounded-paper bg-frame-empty", text: "text-3xl" },
  /** As large as its parent, square-cornered: a print such as a report's subject. */
  fill: { container: "h-full w-full bg-frame-empty", text: "text-5xl" },
};

const FILL = { width: "100%", height: "100%" } as const;

// The ghost fills a little over half the portrait at every size.
const GHOST_PX: Record<AvatarSize, number> = { caption: 10, face: 16, md: 22, header: 22, lg: 44, fill: 64 };

export const getInitial = (name: string | null | undefined): string => name?.trim().charAt(0).toUpperCase() || "E";

/**
 * Avatar URLs are re-signed on every fetch and expire after 15 minutes, so the
 * full URL is useless as a cache key. The path names the uploaded object
 * (`avatars/{userId}/{uploadId}`) and only changes when the avatar does.
 */
export const getAvatarCacheKey = (userId: string, uri: string): string => {
  const path = uri.split("?")[0];
  return `avatar:${userId}:${path}`;
};

export const Avatar = ({ userId, name, uri, size = "md" }: AvatarProps) => {
  const cacheKey = uri ? getAvatarCacheKey(userId, uri) : null;
  const { link, onError } = useHeldLink(uri, cacheKey);
  const classes = SIZE_CLASSES[size];

  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className={`${classes.container} items-center justify-center overflow-hidden`}
    >
      {link && cacheKey ? (
        <Image
          testID="avatar-image"
          source={{ uri: link, cacheKey }}
          style={FILL}
          contentFit="cover"
          cachePolicy="memory-disk"
          transition={150}
          onError={onError}
        />
      ) : (
        // Part of the picture, which doesn't grow with the phone's text size.
        <Text allowFontScaling={false} className={`${classes.text} font-display text-text`} style={titleRoom()}>
          {getInitial(name)}
        </Text>
      )}
    </View>
  );
};

/**
 * The portrait of an uploader who deleted their account: one ghost for every
 * such person, so frames can't be grouped back to whoever took them.
 */
export const DeletedAvatar = ({ size = "md" }: { size?: AvatarSize }) => (
  <View
    testID="deleted-avatar"
    accessibilityElementsHidden
    importantForAccessibility="no-hide-descendants"
    className={`${SIZE_CLASSES[size].container} items-center justify-center overflow-hidden`}
  >
    <AppIcon icon={Ghost} size={GHOST_PX[size]} color={colorTokens.text2} />
  </View>
);
