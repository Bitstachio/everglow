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

// Mono letters advance about 0.7em with the leader label's tracking; the words
// keep inside the middle three quarters of the ring.
const ADVANCE_EM = 0.7;
const WORDS_SPAN = 0.74;

/** The largest type, up to `share` of the ring, that still fits `text` on one line. */
const fittedSize = (text: string, ring: number, share: number) =>
  Math.floor(Math.min(ring * share, (ring * WORDS_SPAN) / (Math.max(text.length, 1) * ADVANCE_EM)));

const scaledType = (fontSize: number) => ({
  fontSize,
  lineHeight: Math.round(fontSize * 1.2),
  letterSpacing: fontSize * 0.1,
});

/**
 * A round rubber stamp. Decorative: it repeats the button or the reason in
 * the text beside it, so assistive tech skips it.
 */
export const Stamp = ({ title, subtitle, tone = "stamp", size, className = "" }: StampProps) => {
  const ink = tone === "stamp" ? "text-stamp" : "text-pencil";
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
        style={size ? scaledType(fittedSize(title, size, 0.17)) : undefined}
        className={`font-mono-semibold uppercase ${size ? "" : "text-leader-label"} ${ink}`}
      >
        {title}
      </Text>
      {subtitle ? (
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.75}
          style={size ? scaledType(fittedSize(subtitle, size, 0.09)) : undefined}
          className={`font-mono uppercase ${size ? "" : "text-frame-label"} ${ink}`}
        >
          {subtitle}
        </Text>
      ) : null}
    </View>
  );
};
