import { usePageInFront } from "@/hooks/use-page-in-front";
import { useIsPhoneSheetOpen } from "@/lib/phone-sheet";
import { createContext, use, useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
// eslint-disable-next-line local/no-native-modal -- this is the one the others use
import { Modal, Platform, type ModalProps } from "react-native";

/** Tells the modal around this one that this one is on the screen, until the returned function is called. */
const OuterModalContext = createContext<(() => () => void) | null>(null);

type PageModalProps = Omit<ModalProps, "visible"> & {
  visible: boolean;
  /** Still visible, but already on its way out: it goes on leaving when another page opens. */
  leaving?: boolean;
  /** Another page is in front, so the content is taken down. It is drawn again once this page is back. */
  onSetAside?: () => void;
};

/**
 * A native modal that belongs to its page. The system draws a modal over every
 * page, so one that is open would hide a page opened from a notification. This
 * one is set aside while another page is in front, and is back in its place
 * with the page. Its content is mounted again then, so what a person typed or
 * chose has to be kept outside it.
 */
export const PageModal = ({ visible, leaving = false, onSetAside, onDismiss, children, ...modal }: PageModalProps) => {
  const inFront = usePageInFront();
  const [wasAside, setWasAside] = useState(false);
  const aside = visible && !inFront && (wasAside || !leaving);
  if (aside !== wasAside) setWasAside(aside);

  // An iPhone closes only what is on top: asked to close a modal with another in it, or with the share sheet over it,
  // it closes that one and leaves the modal standing, empty. So the modal waits until nothing is over it.
  const [innerCount, setInnerCount] = useState(0);
  const addInner = useCallback(() => {
    setInnerCount((count) => count + 1);
    return () => setInnerCount((count) => count - 1);
  }, []);
  const isPhoneSheetOpen = useIsPhoneSheetOpen() && Platform.OS === "ios";
  const [onScreen, setOnScreen] = useState(visible && !aside);
  const [hadGone, setHadGone] = useState(false);
  // Once gone it stays so: a share sheet on the page in front has nothing to do with this one.
  const gone = aside && (hadGone || !onScreen || (innerCount === 0 && !isPhoneSheetOpen));
  if (gone !== hadGone) setHadGone(gone);
  const shown = visible && !gone;

  // An iPhone says when the modal has gone. Elsewhere it goes at once.
  if (shown && !onScreen) setOnScreen(true);
  if (!shown && onScreen && Platform.OS !== "ios") setOnScreen(false);

  const addToOuter = use(OuterModalContext);
  useEffect(() => (onScreen ? addToOuter?.() : undefined), [onScreen, addToOuter]);

  const tellSetAside = useEffectEvent(() => onSetAside?.());
  useEffect(() => {
    if (gone) tellSetAside();
  }, [gone]);

  // Closed while it was set aside, there is nothing left for the iPhone to dismiss, so it would never say so.
  const wasVisible = useRef(visible);
  const closedUnseen = useEffectEvent(() => {
    if (Platform.OS === "ios" && !onScreen) onDismiss?.();
  });
  useEffect(() => {
    if (wasVisible.current && !visible) closedUnseen();
    wasVisible.current = visible;
  }, [visible]);

  return (
    <Modal
      {...modal}
      visible={shown}
      onDismiss={() => {
        if (!shown) setOnScreen(false);
        // Set aside, it is still open, whatever the phone says.
        if (!aside) onDismiss?.();
      }}
    >
      <OuterModalContext value={addInner}>{children}</OuterModalContext>
    </Modal>
  );
};
