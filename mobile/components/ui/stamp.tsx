import { Text, View } from "react-native";

type StampProps = {
  /** The stamped word, for example "Join". */
  title: string;
  /** The line under it, for example "The roll". */
  subtitle?: string;
  /** `stamp` on the invite; `pencil` for a returned invite. Default: stamp. */
  tone?: "stamp" | "pencil";
  /**
   * The ring's width in points. Leave it out for the 96pt stamp in an
   * invite's corner; a larger one, such as a returned invite's, scales its
   * ring and words with it.
   */
  size?: number;
  className?: string;
};

const DEFAULT_SIZE = 96;
// IBM Plex Mono glyphs advance 0.6em; titles add 0.1em letter-spacing (0.7em total).
const SUBTITLE_ADVANCE_EM = 0.6;
const TITLE_ADVANCE_EM = 0.7;
const TITLE_TRACKING_EM = 0.1;
// Words stay inside the middle three quarters of the ring, clear of border-3 and px-2.
const WORDS_SPAN = 0.74;
// Matches `text-leader-label` (13.5pt) and `text-frame-label` (11pt) on the default 96pt ring.
const DEFAULT_TITLE_SIZE = 13.5;
const DEFAULT_SUBTITLE_SIZE = 11;
const MIN_FONT_SIZE = 7;

/** The largest type, up to `max`, that still fits `text` on one line inside `ring`. */
const fittedSize = (text: string, ring: number, max: number, advanceEm: number) =>
  Math.max(MIN_FONT_SIZE, Math.floor(Math.min(max, (ring * WORDS_SPAN) / (Math.max(text.length, 1) * advanceEm))));

const fitsAt = (text: string, ring: number, fontSize: number, advanceEm: number) =>
  Math.max(text.length, 1) * fontSize * advanceEm <= ring * WORDS_SPAN;

const scaledType = (fontSize: number, trackingEm: number) => ({
  fontSize,
  lineHeight: Math.round(fontSize * 1.2),
  letterSpacing: fontSize * trackingEm,
});

/**
 * A round rubber stamp. Decorative: it repeats the button or the reason in
 * the text beside it, so assistive tech skips it.
 */
export const Stamp = ({ title, subtitle, tone = "stamp", size, className = "" }: StampProps) => {
  const ink = tone === "stamp" ? "text-stamp" : "text-pencil";
  const ring = size ?? DEFAULT_SIZE;
  const titleMax = size ? size * 0.17 : DEFAULT_TITLE_SIZE;
  const subtitleMax = size ? size * 0.09 : DEFAULT_SUBTITLE_SIZE;
  // On the default 96pt ring, keep the standard type tokens when the line fits;
  // shrink long words upfront so they never truncate where adjustsFontSizeToFit isn't supported.
  const titleStyle =
    size || !fitsAt(title, ring, titleMax, TITLE_ADVANCE_EM)
      ? scaledType(fittedSize(title, ring, titleMax, TITLE_ADVANCE_EM), TITLE_TRACKING_EM)
      : undefined;
  const subtitleStyle =
    subtitle && (size || !fitsAt(subtitle, ring, subtitleMax, SUBTITLE_ADVANCE_EM))
      ? scaledType(fittedSize(subtitle, ring, subtitleMax, SUBTITLE_ADVANCE_EM), 0)
      : undefined;

  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={size ? { width: size, height: size, borderWidth: Math.max(3, Math.round(size / 32)) } : undefined}
      className={[
        // A fixed 96pt, as drawn, so the words always fit inside the ring.
        size ? "" : "size-[96px] border-3",
        "-rotate-12 items-center justify-center rounded-full px-2",
        tone === "stamp" ? "border-stamp" : "border-pencil",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.75}
        style={titleStyle}
        className={["font-mono-semibold uppercase", titleStyle ? "" : "text-leader-label", ink]
          .filter(Boolean)
          .join(" ")}
      >
        {title}
      </Text>
      {subtitle ? (
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.75}
          style={subtitleStyle}
          className={["font-mono uppercase", subtitleStyle ? "" : "text-frame-label", ink].filter(Boolean).join(" ")}
        >
          {subtitle}
        </Text>
      ) : null}
    </View>
  );
};
