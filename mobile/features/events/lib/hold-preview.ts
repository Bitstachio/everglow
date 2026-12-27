/** A square on the screen: where a photo sits in the grid. */
export type Square = { x: number; y: number; size: number };

/** The tile a photo is lifted from and goes back to. */
export type HeldTile = {
  /** Where it is now; it may have moved along since the last time. */
  measure: (then: (square: Square) => void) => void;
  /** Leaves its place empty while the photo is above the page. */
  show: (visible: boolean) => void;
};

/** How long a hold takes, and how much smaller the photo has got by then. */
export const HOLD_MS = 400;
export const HELD_SCALE = 0.95;

/** Between the photo and its options. */
export const OPTIONS_GAP = 10.5;
/** Kept free at the top and the bottom of the safe area. */
const EDGE = 7;
/** On each side, as on the page. */
const GUTTER = 17.5;
/** The options stay readable under a narrow photo. */
const MIN_OPTIONS_WIDTH = 280;
/** Options too tall to leave this much for the photo scroll instead. */
const MIN_PHOTO_HEIGHT = 96;

/**
 * Where a held photo goes: whole, as large as fits in half the screen, and as
 * close to its place in the grid as leaves its options right under it.
 */
export const placePreview = ({
  screen,
  insets,
  tile,
  aspect,
  optionsHeight,
  textScale,
}: {
  screen: { width: number; height: number };
  insets: { top: number; bottom: number };
  tile: Square;
  /** Width over height. */
  aspect: number;
  /** All of them, unscrolled. */
  optionsHeight: number;
  textScale: number;
}) => {
  const top = insets.top + EDGE;
  const bottom = screen.height - insets.bottom - EDGE;
  const maxWidth = screen.width - 2 * GUTTER;
  const options = Math.min(optionsHeight, bottom - top - OPTIONS_GAP - MIN_PHOTO_HEIGHT);
  const maxHeight = Math.min(screen.height / 2, bottom - top - OPTIONS_GAP - options);
  const width = Math.min(maxWidth, maxHeight * aspect);
  const height = width / aspect;
  const lowest = bottom - options - OPTIONS_GAP - height;
  return {
    x: (screen.width - width) / 2,
    y: Math.max(top, Math.min(lowest, tile.y + tile.size / 2 - height / 2)),
    width,
    height,
    optionsWidth: Math.min(maxWidth, Math.max(width, MIN_OPTIONS_WIDTH * Math.max(1, textScale))),
    optionsHeight: options,
  };
};

/** Width over height of the photos drawn in the grid, so one that is held opens to its own shape at once. */
const shapes = new Map<string, number>();

export const rememberShape = (photoId: string, { width, height }: { width: number; height: number }) => {
  if (width > 0 && height > 0) shapes.set(photoId, width / height);
};
export const shapeOf = (photoId: string) => shapes.get(photoId);
