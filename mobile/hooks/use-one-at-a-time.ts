import { useCallback, useRef } from "react";

/**
 * Lets an action run once per tap. A busy flag in state (`isPending`) only
 * turns on with the next render, so on a busy phone two quick taps both get
 * past it and send twice. `start` answers at once: false while the action is
 * already running. Call `finish` when it may run again, and leave it out when
 * the screen is on its way out, so a late tap can't send once more.
 *
 * With a form, `start` goes before `handleSubmit`, not inside it: the form ends
 * `isSubmitting` after any submit, also one that was turned away inside it, and
 * the fields would open again while the first save still runs.
 */
export const useOneAtATime = () => {
  const running = useRef(false);
  const start = useCallback(() => {
    if (running.current) return false;
    running.current = true;
    return true;
  }, []);
  const finish = useCallback(() => {
    running.current = false;
  }, []);
  return { start, finish };
};
