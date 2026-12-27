"use client";

import {
  createContext,
  type FocusEvent,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Button, PageLink } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";

const MOST_AT_ONCE = 3;
const TIME_SHOWN = 6000;
const DIALOG_CHECK = 100;

type ToastContent = {
  /** One short sentence about what happened, such as "Account suspended." */
  message: string;
  /** Green for something that worked. No red: a refusal or an error stays where it can be dealt with. */
  tone?: "green" | "gray";
  /** One thing to do next. A toast that has one stays until it is closed. */
  action?: { label: string; href: string } | { label: string; onClick: () => void };
};

type SentToast = ToastContent & { id: number };

/** Without the provider it does nothing, which is fine because the page itself always shows what changed too. */
const ToastContext = createContext<(toast: ToastContent) => void>(() => {});

/**
 * Says in passing that something worked, above all when what changed isn't in view. It outlives moving to another page
 * and refreshing this one, but not a full load. It can be called while a dialog is still open.
 */
export const useToast = () => useContext(ToastContext);

/** The newest first. When there are too many, the oldest goes, but one with something to do only if it has to. */
const withNewest = (shown: SentToast[], toast: SentToast) => {
  if (shown.length < MOST_AT_ONCE) return [toast, ...shown];
  const dropped = shown.findLast(({ action }) => !action) ?? shown.at(-1);
  return [toast, ...shown.filter((other) => other !== dropped)];
};

const onVisibilityChange = (listener: () => void) => {
  document.addEventListener("visibilitychange", listener);
  return () => document.removeEventListener("visibilitychange", listener);
};

type ToastProps = {
  toast: SentToast;
  isPaused: boolean;
  /** Puts the focus where it was before it came to the toasts. */
  returnFocus: () => void;
  onClose: (id: number) => void;
};

const Toast = ({ toast: { id, message, tone = "green", action }, isPaused, returnFocus, onClose }: ToastProps) => {
  const ref = useRef<HTMLDivElement>(null);
  const timeLeft = useRef(TIME_SHOWN);
  const stays = action !== undefined;

  useEffect(() => {
    if (stays || isPaused) return;
    const startedAt = Date.now();
    const timer = setTimeout(() => onClose(id), timeLeft.current);
    return () => {
      clearTimeout(timer);
      timeLeft.current -= Date.now() - startedAt;
    };
  }, [id, stays, isPaused, onClose]);

  // A layout effect, because the focus has to leave before the toast does, or it would be lost.
  useLayoutEffect(() => {
    const toast = ref.current;
    return () => {
      const focused = document.activeElement;
      if (!(focused instanceof HTMLElement) || !toast?.contains(focused)) return;
      focused.blur();
      returnFocus();
    };
  }, [returnFocus]);

  return (
    <div
      ref={ref}
      className="pointer-events-auto flex items-center gap-3 rounded-card bg-background py-2.5 pr-2.5 pl-4 shadow-dialog transition duration-200 starting:opacity-0 motion-safe:starting:translate-y-3"
    >
      {tone === "green" && (
        <span className="text-green-900">
          <Icon name="check" />
        </span>
      )}
      <p className="min-w-0 flex-1 text-pretty wrap-break-word">{message}</p>
      {action && "href" in action && (
        <PageLink href={action.href} onClick={() => onClose(id)}>
          {action.label}
        </PageLink>
      )}
      {action && "onClick" in action && (
        <Button
          onClick={() => {
            onClose(id);
            action.onClick();
          }}
        >
          {action.label}
        </Button>
      )}
      <button
        type="button"
        aria-label="Close Notification"
        onClick={() => onClose(id)}
        className="flex size-8 flex-none cursor-pointer items-center justify-center rounded-control text-gray-900 hover:bg-gray-100 hover:text-gray-1000 pointer-coarse:size-11"
      >
        <Icon name="close" />
      </button>
    </div>
  );
};

/** Goes around every page, in the root layout, so that a toast outlives the page that sent it. */
export const ToastProvider = ({ children }: { children: ReactNode }) => {
  const [waiting, setWaiting] = useState<SentToast[]>([]);
  const [shown, setShown] = useState<SentToast[]>([]);
  const [isHovered, setIsHovered] = useState(false);
  const [isFocused, setIsFocused] = useState(false);
  const isHidden = useSyncExternalStore(
    onVisibilityChange,
    () => document.hidden,
    () => false,
  );
  const sent = useRef(0);
  const cameFrom = useRef<HTMLElement | null>(null);

  const send = useCallback((toast: ToastContent) => {
    sent.current += 1;
    const id = sent.current;
    setWaiting((current) => [...current, { ...toast, id }]);
  }, []);

  const close = useCallback((id: number) => {
    setShown((current) => current.filter((toast) => toast.id !== id));
    // The pointer was on the one that goes. If another one takes its place, the browser says so.
    setIsHovered(false);
  }, []);

  const returnFocus = useCallback(() => {
    // React doesn't hear the focus leave while it is taking the toast away.
    setIsFocused(false);
    cameFrom.current?.focus({ preventScroll: true });
  }, []);

  // While a dialog is open, everything outside it is covered, can't be pressed and isn't read out.
  useEffect(() => {
    if (waiting.length === 0) return;
    const timer = setInterval(() => {
      if (document.querySelector("dialog[open]")) return;
      setShown((current) => waiting.reduce(withNewest, current));
      setWaiting((current) => current.filter((toast) => !waiting.includes(toast)));
    }, DIALOG_CHECK);
    return () => clearInterval(timer);
  }, [waiting]);

  const holdForFocus = ({ relatedTarget, currentTarget }: FocusEvent) => {
    if (currentTarget.contains(relatedTarget)) return;
    cameFrom.current = relatedTarget instanceof HTMLElement ? relatedTarget : null;
    setIsFocused(true);
  };

  return (
    <ToastContext value={send}>
      {children}
      {/* Always in the page: a screen reader only reads what is added to a region it already knows. */}
      <section
        aria-label="Notifications"
        aria-live="polite"
        aria-relevant="additions"
        onPointerOver={() => setIsHovered(true)}
        onPointerLeave={() => setIsHovered(false)}
        onFocus={holdForFocus}
        onBlur={({ relatedTarget, currentTarget }) => setIsFocused(currentTarget.contains(relatedTarget))}
        className="pointer-events-none fixed inset-x-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-20 flex flex-col-reverse gap-2 sm:left-auto sm:w-105 print:hidden"
      >
        {shown.map((toast) => (
          <Toast
            key={toast.id}
            toast={toast}
            isPaused={isHovered || isFocused || isHidden}
            returnFocus={returnFocus}
            onClose={close}
          />
        ))}
      </section>
    </ToastContext>
  );
};
