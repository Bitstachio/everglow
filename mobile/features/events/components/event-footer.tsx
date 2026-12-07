import { Button } from "@/components/ui/button";
import { EdgePrint } from "@/components/ui/edge-print";
import { GreasePencil } from "@/components/ui/grease-pencil";
import { PencilNote } from "@/components/ui/pencil-note";
import { AddPhotosButton } from "@/components/ui/add-photos-button";
import { useState, type ReactNode } from "react";
import { View, type LayoutChangeEvent } from "react-native";

/**
 * What sits at the foot of the event:
 * - shutter: Save all · add photos · optional Invite (07.4–07.8)
 * - locked: the add control locked, with optional why (07.2, 07.10, 08.7)
 * - stopped: the open footer, with a word ("Full", "On hold") in the shutter; pressing it says why
 * - viewer: Save all only (People is on the band like every other role)
 * - text: a single text button on the right, such as "End early" (07.11)
 */
export type EventFooterProps =
  | {
      kind: "shutter";
      addPhotosLabel: string;
      /** Edge print under the row while photos develop. */
      progress?: string;
      busy: boolean;
      onAddPhotos: () => void;
      save: FooterAction;
      /** Organizer Invite; People lives on the band. */
      right?: FooterAction;
      /** Circle the shutter: the first shot (07.4) and the last day (07.8). */
      circled?: boolean;
      /** "first shot's yours ↓" over the shutter (07.4). */
      note?: string;
    }
  | {
      kind: "locked";
      /** Reason under the row; omit when the screen already says why (upcoming). */
      label?: string;
      accessibilityLabel: string;
      save?: FooterAction;
      right?: FooterAction;
    }
  | {
      kind: "stopped";
      /** Shown in the shutter in place of the plus: "Full", "On hold". */
      word: string;
      accessibilityLabel: string;
      /** Opens the sheet that says why, and what to do about it. */
      onPress: () => void;
      save: FooterAction;
      right?: FooterAction;
    }
  | { kind: "viewer"; save: FooterAction }
  | { kind: "text"; action: FooterAction }
  | { kind: "none" };

type EventFooterOwnProps = { bottomInset: number; status?: ReactNode };

export type FooterAction = {
  title: string;
  accessibilityLabel: string;
  onPress: () => void;
  disabled?: boolean;
  /** Opens another screen: the button draws the forward mark. */
  forward?: boolean;
};

const FADE_HEIGHT = 64;

// Fade the sheet into the opaque control area so photos never sit behind the actions.
const BottomFade = () => (
  <View
    pointerEvents="none"
    className="absolute left-0 right-0"
    style={{
      bottom: "100%",
      height: FADE_HEIGHT,
      experimental_backgroundImage: "linear-gradient(to bottom, rgba(14,14,14,0) 0%, rgba(14,14,14,1) 100%)",
    }}
  />
);

const TextAction = ({ action }: { action: FooterAction }) => (
  <Button
    variant="ghost"
    fullWidth={false}
    title={action.title}
    accessibilityLabel={action.accessibilityLabel}
    onPress={action.onPress}
    disabled={action.disabled}
    forward={action.forward}
  />
);

/** Save all on the left, something on the right, and what's between them. */
const Row = ({ left, middle, right }: { left?: ReactNode; middle?: ReactNode; right?: ReactNode }) => (
  <View className="flex-row items-center justify-between px-3">
    <View className="flex-1 items-start">{left}</View>
    {middle ?? null}
    <View className="flex-1 flex-row justify-end">{right}</View>
  </View>
);

/**
 * Shared chrome for shutter, locked, and viewer: one action row, and a caption
 * only when there is something to say. No empty reserved strip under the row.
 */
const ActionBar = ({
  left,
  middle,
  right,
  caption,
  captionTone,
}: {
  left?: ReactNode;
  middle?: ReactNode;
  right?: ReactNode;
  caption?: string;
  captionTone?: "text";
}) => (
  <View className={caption ? "gap-2" : undefined}>
    <Row left={left} middle={middle} right={right} />
    {caption ? (
      <EdgePrint tone={captionTone} className="text-center">
        {caption}
      </EdgePrint>
    ) : null}
  </View>
);

// How far the pencil ring reaches past the shutter.
const RING_MARGIN = 12;

/** The shutter, circled in pencil when it's the one thing to do. Sized from its own layout, so the ring stays centred. */
const CircledAddPhotos = ({ circled, children }: { circled: boolean; children: ReactNode }) => {
  const [size, setSize] = useState(0);
  const onLayout = (event: LayoutChangeEvent) => setSize(Math.round(event.nativeEvent.layout.width));

  return (
    <View className="items-center" onLayout={circled ? onLayout : undefined}>
      {children}
      {circled && size > 0 ? (
        <View className="absolute" style={{ left: -RING_MARGIN, top: -RING_MARGIN }}>
          <GreasePencil mark="ring" width={size + 2 * RING_MARGIN} height={size + 2 * RING_MARGIN} seed={11} drawOn />
        </View>
      ) : null}
    </View>
  );
};

export const EventFooter = ({ bottomInset, status, ...props }: EventFooterProps & EventFooterOwnProps) => {
  if (props.kind === "none") return null;

  return (
    <View pointerEvents="box-none" className="absolute bottom-0 left-0 right-0 bg-ground pt-3">
      <BottomFade />
      <View style={{ paddingBottom: bottomInset + 8 }}>
        {status}
        {props.kind === "shutter" ? (
          <>
            {props.note ? (
              <View className="mb-2 items-center">
                <PencilNote>{props.note}</PencilNote>
              </View>
            ) : null}
            <ActionBar
              left={<TextAction action={props.save} />}
              middle={
                <CircledAddPhotos circled={props.circled ?? false}>
                  <AddPhotosButton
                    testID="event-add-photos"
                    accessibilityLabel={props.addPhotosLabel}
                    disabled={props.busy}
                    onPress={props.onAddPhotos}
                  />
                </CircledAddPhotos>
              }
              right={props.right ? <TextAction action={props.right} /> : null}
              caption={props.progress}
              captionTone="text"
            />
          </>
        ) : null}

        {props.kind === "locked" ? (
          <ActionBar
            left={props.save ? <TextAction action={props.save} /> : null}
            middle={<AddPhotosButton accessibilityLabel={props.accessibilityLabel} locked />}
            right={props.right ? <TextAction action={props.right} /> : null}
            caption={props.label}
          />
        ) : null}

        {props.kind === "stopped" ? (
          <ActionBar
            left={<TextAction action={props.save} />}
            middle={
              <AddPhotosButton
                testID="event-footer-word"
                accessibilityLabel={props.accessibilityLabel}
                word={props.word}
                onPress={props.onPress}
              />
            }
            right={props.right ? <TextAction action={props.right} /> : null}
          />
        ) : null}

        {props.kind === "viewer" ? <ActionBar left={<TextAction action={props.save} />} /> : null}

        {props.kind === "text" ? (
          <View className="flex-row justify-end px-3 pb-4">
            <TextAction action={props.action} />
          </View>
        ) : null}
      </View>
    </View>
  );
};
