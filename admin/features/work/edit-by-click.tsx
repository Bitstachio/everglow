import { type MouseEvent, type ReactNode, useEffect, useRef } from "react";

/** The second click of a double click, which selects a word, comes within this time. */
const DOUBLE_CLICK_MS = 250;

const hasSelection = () => getSelection()?.isCollapsed === false;

/**
 * A text that a click turns into its editor. Links and boxes in it do their own thing, and selecting some of it, or
 * taking that away again, isn't a click on it. For the mouse and for touch only: there has to be a button as well.
 */
export const EditByClick = ({ onEdit, children }: { onEdit: () => void; children: ReactNode }) => {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const hadSelection = useRef(false);
  useEffect(() => () => clearTimeout(timer.current), []);

  const onClick = ({ target, detail, nativeEvent }: MouseEvent) => {
    clearTimeout(timer.current);
    if (detail > 1 || hadSelection.current || hasSelection()) return;
    if (target instanceof Element && target.closest("a, button, input, [role=region]")) return;
    // A finger selects by holding, so there is nothing to wait for.
    const isMouse = "pointerType" in nativeEvent && nativeEvent.pointerType === "mouse";
    timer.current = setTimeout(() => hasSelection() || onEdit(), isMouse ? DOUBLE_CLICK_MS : 0);
  };

  return (
    <div
      onPointerDown={() => (hadSelection.current = hasSelection())}
      onClick={onClick}
      className="-m-2 cursor-text rounded-control p-2 hover:bg-background-subtle"
    >
      {children}
    </div>
  );
};
