import { askForRequiredUpdate } from "@/lib/api/required-update";
import { focusManager } from "@tanstack/react-query";
import { useEffect, useState } from "react";

/**
 * Where to get the new version, once Everglow says that this one no longer works. It asks at the start and on each
 * return to the app. Only a clear answer changes anything, so the page doesn't blink while it asks again.
 */
export const useRequiredUpdate = (): string | null => {
  const [storeUrl, setStoreUrl] = useState<string | null>(null);

  useEffect(() => {
    let asking = false;
    const ask = async () => {
      if (asking) return;
      asking = true;
      const answer = await askForRequiredUpdate();
      asking = false;
      if (answer !== undefined) setStoreUrl(answer);
    };
    void ask();
    return focusManager.subscribe((focused) => {
      if (focused) void ask();
    });
  }, []);

  return storeUrl;
};
