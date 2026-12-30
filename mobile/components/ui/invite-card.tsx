import { MaxTextScale } from "@/constants/text-scale";
import { colorTokens } from "@/theme/tokens";
import { useState, type ComponentProps, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { GreasePencil } from "./grease-pencil";
import { PaperBox, PaperField } from "./lab-paper";
import { PencilNote } from "./pencil-note";

type InviteField = ComponentProps<typeof PaperField>;

/** A printed box. With `onPress` it's a radio button: tapping it ticks that box. */
type InviteOption = { label: string; checked: boolean; onPress?: () => void };

type InviteCardProps = {
  /** Name, date, who's on the roll, pick-up date. Leave values out for a sealed invite. */
  fields: InviteField[];
  /** What the invite admits, as printed boxes: "Participant", "Viewer". */
  options?: InviteOption[];
  /** Written under the boxes in pencil, with an arrow up to the ticked one: what it lets people do. */
  note?: string;
  /** The QR code, centred at the bottom. */
  code?: ReactNode;
  /** An action printed at the foot of the paper, under the code: a `PaperButton`. */
  action?: ReactNode;
  /** A `Stamp` over the paper's bottom right corner, or in the middle with `stampAt`. */
  stamp?: ReactNode;
  /**
   * Where the stamp lands. `corner` (default) beside the note; `middle`
   * centres it in the paper's empty space under the boxes, as the screen's
   * one mark (a returned invite's reason).
   */
  stampAt?: "corner" | "middle";
  /** Dim the paper (a returned invite); the stamp stays at full strength. */
  dimmed?: boolean;
  /** Spoken summary of the filled-in invite, since its parts are laid out visually. */
  accessibilityLabel: string;
};

/**
 * The invite: a photo-lab invite filled in by hand, edge to edge. Every
 * string comes from the caller, translated. Put a `Stamp` beside it to repeat
 * the button.
 */
export const InviteCard = ({
  fields,
  options,
  note,
  code,
  action,
  stamp,
  stampAt = "corner",
  dimmed = false,
  accessibilityLabel,
}: InviteCardProps) => {
  const stampInMiddle = Boolean(stamp) && stampAt === "middle";
  // Where each box sits, so the note's arrow can point at whichever is ticked.
  // Measured once: ticking a box doesn't move any of them.
  const [boxX, setBoxX] = useState<Record<string, number>>({});
  const tickedX = boxX[options?.find((option) => option.checked)?.label ?? ""] ?? 0;

  return (
    // Grows to fill the screen, and is as tall as its own content on a small one, so it can scroll.
    <View className="grow bg-paper">
      <View
        className={[
          // In the middle, the stamp takes the room the paper's printing leaves.
          stampInMiddle ? "px-5 pb-2 pt-2" : "grow px-5 pt-2",
          // The rows end above a stamp in the corner (96pt, 21 from the edge); only a note goes beside it.
          stampInMiddle ? "" : stamp && !note ? "pb-36" : "pb-8",
          dimmed ? "opacity-50" : "",
        ]
          .filter(Boolean)
          .join(" ")}
      >
        {/* One summary for what's written in; the boxes stay separate so they can be tapped. */}
        <View accessible accessibilityLabel={accessibilityLabel} className="pt-1">
          {fields.map((field) => (
            <PaperField key={field.label} {...field} />
          ))}
        </View>
        {options?.length ? (
          <View
            accessibilityRole={options.some((option) => option.onPress) ? "radiogroup" : undefined}
            className="flex-row justify-center gap-4 pt-4"
          >
            {options.map((option) => (
              <Pressable
                key={option.label}
                disabled={!option.onPress}
                onPress={option.onPress}
                onLayout={(event) => {
                  const { x } = event.nativeEvent.layout;
                  setBoxX((measured) => ({ ...measured, [option.label]: x }));
                }}
                accessible={Boolean(option.onPress)}
                accessibilityRole={option.onPress ? "radio" : undefined}
                accessibilityState={option.onPress ? { checked: option.checked } : undefined}
                accessibilityLabel={option.label}
                hitSlop={{ top: 3, bottom: 3 }}
                className="min-h-11 flex-row items-center gap-1.5 active:opacity-60"
              >
                <PaperBox checked={option.checked} />
                {/* Both boxes stay on one line, so that the note's arrow can point at either. */}
                <Text
                  maxFontSizeMultiplier={MaxTextScale.bar}
                  className="font-mono text-edge-print uppercase text-paper-ink"
                >
                  {option.label}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : null}
        {note ? (
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" className="-mt-2">
            {/* The arrow moves to the ticked box; the note stays at the left on one line, so both invites are the same height. */}
            <View testID="invite-note" style={{ marginLeft: tickedX }}>
              <GreasePencil mark="arrow" width={20} height={34} from={[12, 32]} to={[5, 3]} bend={0.25} seed={5} />
            </View>
            {/* Ends before a stamp in the corner, the stamp's own width (size-24). */}
            <PencilNote
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
              className={stamp && !stampInMiddle ? "mr-24" : ""}
            >
              {note}
            </PencilNote>
          </View>
        ) : null}
        {code ? <View className="items-center pb-2 pt-2">{code}</View> : null}
        {action ? <View className="items-center pt-5">{action}</View> : null}
      </View>
      {stampInMiddle ? (
        <View testID="invite-stamp-middle" className="grow items-center justify-center pb-4">
          {stamp}
        </View>
      ) : stamp ? (
        // Stamped over the bottom right, beside the note; takes no row of its own.
        <View className="absolute bottom-6 right-5">{stamp}</View>
      ) : null}
    </View>
  );
};

// The flap in the back's 160 x 100 box, stretched to the paper; its point is rounded.
const FLAP = "M0 0 H160 L83.5 53.6 Q80 56 76.5 53.6 Z";
// A soft shade along the flap's edge: strokes laid over each other, widest first. An SVG blur isn't drawn the same on every phone.
const FLAP_SHADE = [12, 9, 6, 3];

/**
 * The back of a sealed invite: the flap folded down to a point with the
 * seal across it, and no event details on it. For an invite that opens only
 * once you sign in (06.3); the filled-in `InviteCard` is its front.
 */
export const InviteCardBack = ({ stamp, accessibilityLabel }: { stamp?: ReactNode; accessibilityLabel: string }) => (
  <View accessible accessibilityLabel={accessibilityLabel} className="min-h-52 grow overflow-hidden bg-paper">
    <View className="absolute inset-0">
      <Svg width="100%" height="100%" viewBox="0 0 160 100" preserveAspectRatio="none">
        {/* The side folds, meeting under the flap's point. */}
        <Path
          d="M0 100 L80 50 L160 100"
          fill="none"
          stroke={colorTokens.paperRule}
          strokeWidth="1.5"
          vectorEffect="non-scaling-stroke"
        />
        {FLAP_SHADE.map((width) => (
          <Path
            key={width}
            d={FLAP}
            fill="none"
            stroke={colorTokens.paperInk}
            strokeOpacity="0.03"
            strokeWidth={width}
            vectorEffect="non-scaling-stroke"
          />
        ))}
        <Path d={FLAP} fill={colorTokens.paperFlap} />
      </Svg>
    </View>
    {/* The seal sits across the flap's point. */}
    {stamp ? <View className="absolute inset-0 items-center justify-center pt-6">{stamp}</View> : null}
  </View>
);
