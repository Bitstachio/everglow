"use client";

import { type ReactNode, useRef, useState } from "react";
import { PickList, type PickListProps } from "@/components/ui/pick-list";
import { Popover } from "@/components/ui/popover";
import { useIsReady } from "@/lib/use-draft";

export type PickMenuProps = PickListProps & {
  /** What is chosen now, in the words on the button, so that someone can say what they see. */
  value: string;
  /** What is chosen now, as it is drawn. */
  children: ReactNode;
  /** The button's own look. */
  className: string;
  /** Right before the options are shown. */
  onOpening?: () => void;
};

/**
 * A value that is its own button: a press shows what else it could be, and picking one is all there is to do. The menu
 * then closes, unless several can be chosen. For a choice that belongs in the address use LinkMenu.
 */
export const PickMenu = ({ value, children, className, onOpening, ...list }: PickMenuProps) => {
  const [isOpen, setIsOpen] = useState(false);
  const isReady = useIsReady();
  const panel = useRef<HTMLDivElement>(null);
  const focus = useRef<HTMLElement>(null);
  const close = () => panel.current?.hidePopover();

  return (
    <Popover
      ref={panel}
      hasOptions
      isReady={isReady}
      isWide={list.find !== undefined}
      isOverButton={list.isMultiple && !list.find}
      accessibleName={`${list.label}: ${value}`}
      buttonClassName={className}
      label={children}
      // A page can have a hundred of these, so the options are only drawn while it is open.
      onOpening={() => {
        onOpening?.();
        setIsOpen(true);
      }}
      onClosed={() => setIsOpen(false)}
      onOpen={() => {
        focus.current?.focus({ preventScroll: true });
        panel.current?.querySelector("[data-pointed]")?.scrollIntoView({ block: "nearest" });
      }}
    >
      {isOpen && (
        <PickList
          {...list}
          focusRef={focus}
          onLeave={close}
          onPick={(picked) => {
            if (!list.isMultiple) close();
            list.onPick(picked);
          }}
        />
      )}
    </Popover>
  );
};
