"use client";

import { type RefObject, useLayoutEffect, useRef, useTransition } from "react";
import { Button } from "@/components/ui/button";

type RetryButtonProps = {
  /** From the error boundary. */
  retry: () => void;
  variant?: "primary" | "secondary";
  /** Gets the focus once the button is gone. Otherwise the card it was in does, or the page. */
  next?: RefObject<HTMLElement | null>;
};

/** What failed and is there now takes the button's place, and the browser would forget where someone was. */
const useFocusAfter = (next: RetryButtonProps["next"]) => {
  const button = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    const element = button.current!;
    const place = next?.current;
    return () => {
      if (document.activeElement !== element) return;
      const places = [place, element.closest("section"), element.closest("main")];
      // Once React has finished: the card can be new as well.
      queueMicrotask(() => {
        const target = places.find((one) => one?.isConnected);
        if (!target) return;
        if (!target.hasAttribute("tabindex")) target.tabIndex = -1;
        target.focus({ preventScroll: true });
      });
    };
  }, [next]);

  return button;
};

/** Loads what failed again. */
export const RetryButton = ({ retry, variant, next }: RetryButtonProps) => {
  const [isPending, startTransition] = useTransition();
  const button = useFocusAfter(next);

  return (
    <Button ref={button} variant={variant} isBusy={isPending} onClick={() => startTransition(retry)}>
      {isPending ? "Trying…" : "Try Again"}
    </Button>
  );
};
