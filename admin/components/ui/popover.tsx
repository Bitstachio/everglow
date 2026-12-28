"use client";

import { type MouseEvent, type ReactNode, type Ref, type ToggleEvent, useId } from "react";

type PopoverProps = {
  /** What the button says. */
  label: ReactNode;
  /** What a screen reader says instead, when the button is only an icon or needs more words. */
  accessibleName?: string;
  /** The button's own look. */
  buttonClassName: string;
  /** Choosing a link or a button in here closes it. */
  children: ReactNode;
  /** The panel, for closing it from inside. */
  ref?: Ref<HTMLDivElement>;
  /** Tells a screen reader that a list of options opens, and not some links or buttons. */
  hasOptions?: boolean;
  /** Lies over the button, so that it stays where it is when what is chosen makes the button grow. */
  isOverButton?: boolean;
  /** As wide as a panel gets, so that it doesn't change its size while its content does. */
  isWide?: boolean;
  /** Right before it is drawn. */
  onOpening?: () => void;
  /** Once it is there and can take the focus. */
  onOpen?: () => void;
  /** Once it is gone. What had the focus inside has to stay until then, or the browser can't give it back. */
  onClosed?: () => void;
  /** Off until the page can fill the panel. */
  isReady?: boolean;
};

const closeOnChoice = ({ target, currentTarget }: MouseEvent<HTMLElement>) => {
  if (target instanceof Element && target.closest("a, button")) currentTarget.hidePopover();
};

const places = {
  // The last resort is as wide as the screen, for a button in the middle of a narrow one.
  under:
    "supports-[position-area:bottom]:my-1 supports-[position-area:bottom]:[position-area:bottom_span-right] [position-try-fallbacks:flip-inline,flip-block,flip-block_flip-inline,bottom_span-all,top_span-all]",
  over: "supports-[position-area:bottom]:[position-area:span-bottom_span-right] [position-try-fallbacks:flip-inline,flip-block,flip-block_flip-inline,span-bottom_span-all,span-top_span-all]",
};

/**
 * A button that opens a small panel next to it. The browser's own popover closes it on Escape or a press elsewhere,
 * gives the focus back and draws it above everything, so a table or a column that scrolls can't cut it off. A browser
 * that can't place it beside the button shows it in the middle of the screen.
 */
export const Popover = ({
  label,
  accessibleName,
  buttonClassName,
  children,
  ref,
  hasOptions = false,
  isOverButton = false,
  isWide = false,
  onOpening,
  onOpen,
  onClosed,
  isReady = true,
}: PopoverProps) => {
  const id = useId();

  return (
    <>
      <button
        type="button"
        popoverTarget={isReady ? id : undefined}
        aria-haspopup={hasOptions ? "listbox" : undefined}
        aria-label={accessibleName}
        className={buttonClassName}
      >
        {label}
      </button>
      <div
        ref={ref}
        id={id}
        popover="auto"
        onClick={closeOnChoice}
        onBeforeToggle={(event: ToggleEvent) => event.newState === "open" && onOpening?.()}
        onToggle={(event: ToggleEvent) => (event.newState === "open" ? onOpen?.() : onClosed?.())}
        className={`max-h-80 max-w-72 min-w-48 overflow-y-auto ${isWide ? "w-72" : ""} rounded-card bg-background p-1.5 text-sm text-gray-1000 shadow-dialog supports-[position-area:bottom]:m-0 ${places[isOverButton ? "over" : "under"]}`}
      >
        {children}
      </div>
    </>
  );
};
