"use client";

import { fetchInvite, InviteResult, inviteTokenFromAddress } from "@/lib/invites";
import { useEffect, useState, useSyncExternalStore } from "react";

const subscribe = () => () => {};

/**
 * The invite this address leads to. The site is static, so the token is read in
 * the browser: `undefined` until then, `null` when the address isn't an invite.
 */
export const useInvite = () => {
  const token = useSyncExternalStore<string | null | undefined>(
    subscribe,
    () => inviteTokenFromAddress(window.location),
    () => undefined,
  );
  const [result, setResult] = useState<InviteResult | null>(null);

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    void fetchInvite(token, controller.signal).then((next) => {
      if (!controller.signal.aborted) setResult(next);
    });
    return () => controller.abort();
  }, [token]);

  return { token, result };
};
