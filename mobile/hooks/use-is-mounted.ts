import { useCallback, useEffect, useRef } from "react";

/**
 * Asks whether the screen is still there, for code that waited for a request.
 * Someone who has left shouldn't get an alert about it, or have anything open
 * over what they are doing now. `mutate`'s own callbacks already stay quiet
 * after the screen goes; code after `await mutateAsync()` does not.
 */
export const useIsMounted = () => {
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return useCallback(() => mounted.current, []);
};
