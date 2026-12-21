import { useState } from "react";

/**
 * The link to load a remote picture from, or null when there is none to be
 * had. The API signs links anew on every read, while the picture is still the
 * one `cacheKey` names: handing over each new link would load it again and
 * make it blink. So a link stays until it fails, and then the newest is tried.
 */
export const useHeldLink = (newest: string | null | undefined, cacheKey: string | null) => {
  const [held, setHeld] = useState({ link: newest, cacheKey });
  const [failed, setFailed] = useState<string | null>(null);

  const stays = held.cacheKey === cacheKey && held.link !== failed;
  const link = (stays ? held.link : newest) ?? null;
  if (!stays && held.link !== newest) setHeld({ link: newest, cacheKey });

  return { link: link === failed ? null : link, onError: () => setFailed(link) };
};
