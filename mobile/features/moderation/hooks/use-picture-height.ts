import { useState } from "react";
import { useWindowDimensions, type LayoutChangeEvent } from "react-native";

/** The spaces on the page: above the picture, and between it and the details. */
export const PAGE_TOP = 14;
export const PICTURE_GAP = 21;

/** A note's label and its first two lines, with the space around them. The line about Everglow needs no more. */
const NOTE_START = { text: 16 + 2 * 20, space: 20 };

/** Low enough to leave room for the reason at large text, and tall enough for "Tap to look". */
const LOWEST = 120;

/**
 * How tall the picture at the top of a report can be. It is square when there
 * is room. Otherwise it gives way, so the details and the start of the text
 * below them are in view without scrolling.
 */
export const usePictureHeight = (hasText: boolean) => {
  const { fontScale } = useWindowDimensions();
  const [page, setPage] = useState<number>();
  const [details, setDetails] = useState<{ width: number; height: number }>();

  const note = hasText ? NOTE_START.text * fontScale + NOTE_START.space : 0;
  const height =
    page && details
      ? Math.min(details.width, Math.max(LOWEST, page - PAGE_TOP - PICTURE_GAP - details.height - note))
      : undefined;

  return {
    /** Unknown until the page is laid out: square until then. */
    height,
    onPageLayout: ({ nativeEvent }: LayoutChangeEvent) => setPage(nativeEvent.layout.height),
    onDetailsLayout: ({ nativeEvent }: LayoutChangeEvent) => {
      const { width, height: tall } = nativeEvent.layout;
      setDetails((current) =>
        current?.width === width && current.height === tall ? current : { width, height: tall },
      );
    },
  };
};
