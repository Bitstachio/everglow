"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";

/** Also holds what the browser won't store, so that a refusal alone never loses anything. */
const written = new Map<string, string | null>();
const listeners = new Set<() => void>();

const nameOf = (key: string) => `draft:${key}`;

const read = (key: string) => {
  if (!written.has(key)) {
    try {
      written.set(key, sessionStorage.getItem(nameOf(key)));
    } catch {
      written.set(key, null);
    }
  }
  return written.get(key) ?? null;
};

const write = (key: string, value: string | null) => {
  written.set(key, value);
  try {
    if (value === null) sessionStorage.removeItem(nameOf(key));
    else sessionStorage.setItem(nameOf(key), value);
  } catch {
    // Storage is off or full. The draft then lasts until the page is reloaded.
  }
  listeners.forEach((listener) => listener());
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** An older version of the dashboard may have stored something of another shape. */
const isLike = <T>(value: unknown, sample: T): value is T => {
  if (Array.isArray(sample)) return Array.isArray(value);
  if (typeof sample !== "object" || sample === null) return typeof value === typeof sample;
  return (
    typeof value === "object" &&
    value !== null &&
    Object.entries(sample).every(([key, inner]) => isLike((value as Record<string, unknown>)[key], inner))
  );
};

const parse = <T>(stored: string | null, sample: T): T | null => {
  if (stored === null) return null;
  try {
    const value: unknown = JSON.parse(stored);
    return isLike(value, sample) ? value : null;
  } catch {
    return null;
  }
};

/**
 * What someone is writing, kept until it is saved: through a refusal, an outage, a reload, a new sign-in and a wrong
 * press of Back. It stays in this tab and is gone when the tab closes. Put the person's id in the key, so that nobody
 * who signs in after them in the same tab finds it. Null when there is no draft, and always on the server.
 */
export const useDraft = <T>(key: string, sample: T) => {
  const stored = useSyncExternalStore(
    subscribe,
    () => read(key),
    () => null,
  );
  // The sample only says what shape to expect, so a new object with the same shape changes nothing.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const draft = useMemo(() => parse(stored, sample), [stored]);
  const setDraft = useCallback((value: T | null) => write(key, value === null ? null : JSON.stringify(value)), [key]);
  /** The draft as it is now, for code that waited for an answer while someone went on typing. */
  const readDraft = () => parse(read(key), sample);
  return [draft, setDraft, readDraft] as const;
};

const hasDraft = () => {
  try {
    return Object.keys(sessionStorage).some((name) => name.startsWith(nameOf("")));
  } catch {
    return [...written.values()].some((value) => value !== null);
  }
};

/** Whether anything is still being written in this tab, for a page that stands in the place of its form. */
export const useHasDraft = () => useSyncExternalStore(subscribe, hasDraft, () => false);

const never = () => () => {};

/**
 * False until the page can take what is typed. Before that a form is only a picture of itself, and what someone types
 * into it is gone a moment later. Make the form `inert` until then.
 */
export const useIsReady = () =>
  useSyncExternalStore(
    never,
    () => true,
    () => false,
  );
