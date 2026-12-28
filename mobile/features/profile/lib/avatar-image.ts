import { prepareImage, type CropRect, type PickedImage, type PreparedImage } from "@/lib/prepare-image";

/**
 * An avatar is at most 114pt wide on every screen but one, which is 342px on a
 * 3x phone. When an organizer checks a report about a person, it is as wide as
 * the page: about 405pt on the largest iPhone. That is to see who it is, and
 * 640px does that, a little softer than the phone could draw it.
 */
export const AVATAR_MAX_DIMENSION = 640;

export type AvatarImage = PreparedImage;

/**
 * Turns a picked photo into what the avatar API accepts: a square JPEG no
 * larger than AVATAR_MAX_DIMENSION. `crop` is the square the person framed;
 * without it, the centre.
 */
export const prepareAvatarImage = (picked: PickedImage, crop?: CropRect): Promise<AvatarImage> =>
  prepareImage(picked, { aspect: [1, 1], maxWidth: AVATAR_MAX_DIMENSION, crop });
