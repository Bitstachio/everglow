"use client";

import {
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

type DialogProps = {
  title: string;
  /** Who or what it is about, under the title. */
  about: string;
  children: ReactNode;
  /** What the buttons wait for. Above them, so that it is in view however long the rest is. */
  step?: ReactNode;
  /** The buttons: Cancel first, so that it has the focus, and the action last. */
  footer: ReactNode;
  /** Escape was pressed, or the browser closed it. */
  onClose: () => void;
  /** Something is on its way that closing wouldn't stop, so it stays until the answer is here. */
  isBusy?: boolean;
};

/** Holding Enter on the button that opened it would go on to press the ones inside. */
const ignoreHeldEnter = (event: KeyboardEvent) => {
  if (event.key === "Enter" && event.repeat) event.preventDefault();
};

/** Whether there is more in it than fits, also after the window, the text or the zoom has changed. */
const useScrolls = (ref: RefObject<HTMLElement | null>) => {
  const [scrolls, setScrolls] = useState(false);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setScrolls(element.scrollHeight > element.clientHeight));
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);

  return scrolls;
};

/**
 * Asks something before going on, over the page. Open while it is rendered. The browser's own dialog keeps the focus
 * inside, makes the page behind it inert and gives the focus back at the end.
 */
export const Dialog = ({ title, about, children, step, footer, onClose, isBusy = false }: DialogProps) => {
  const ref = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const scrolls = useScrolls(body);
  const titleId = useId();
  const contentId = useId();

  // A layout effect, because it has to close before it leaves the page, or the focus would be lost.
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      // The focus starts on Cancel, so this is how a screen reader gets to say what it is about.
      aria-describedby={contentId}
      // Browsers let a second Escape through whatever `onCancel` says, but not past this.
      closedby={isBusy ? "none" : undefined}
      onKeyDown={ignoreHeldEnter}
      onCancel={(event) => {
        event.preventDefault();
        if (!isBusy) onClose();
      }}
      // This also arrives late, when React has already opened it again, as it does once in development.
      onClose={(event) => {
        if (event.currentTarget.open) return;
        // A browser too old for `closedby` has let the second Escape through.
        if (isBusy) event.currentTarget.showModal();
        else onClose();
      }}
      className="m-auto max-h-[calc(100dvh-3rem)] w-[calc(100%-3rem)] max-w-120 flex-col overflow-hidden rounded-card bg-background p-0 text-gray-1000 shadow-dialog backdrop:bg-overlay open:flex"
    >
      {/* A stop for the keyboard only when there is something to scroll: not every browser makes one by itself. The
          ring goes inside, because the dialog cuts off what sticks out. */}
      <div
        ref={body}
        {...(scrolls && { role: "region", "aria-labelledby": titleId, tabIndex: 0 })}
        className="min-h-0 overflow-y-auto rounded-t-card -outline-offset-2"
      >
        <div id={contentId} className="flex flex-col gap-3 p-6">
          <div className="flex flex-col gap-1">
            <h2 id={titleId} className="text-xl leading-6.5 font-semibold tracking-[-0.02em]">
              {title}
            </h2>
            <p className="text-sm wrap-anywhere text-gray-900">{about}</p>
          </div>
          {children}
        </div>
      </div>
      <div className="flex flex-none flex-col gap-4 border-t border-gray-400 bg-background-subtle px-6 py-4">
        {step}
        <div className="flex flex-wrap justify-between gap-3">{footer}</div>
      </div>
    </dialog>
  );
};
