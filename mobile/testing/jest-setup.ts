import { act as reactAct } from "react";
import { notifyManager, timeoutManager } from "@tanstack/query-core";
import { View } from "react-native";

// The mocked `View` has no `getBoundingClientRect`, which every view has on a phone. Nothing is laid out
// here, so all is 0; a test that needs places gives its own.
View.prototype.getBoundingClientRect = () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0 }) as DOMRect;

// Wrap TanStack Query listener flushes in synchronous `React.act()` so async
// cache updates settle cleanly without emitting spurious act() warnings.
// RNTL v14 only toggles `IS_REACT_ACT_ENVIRONMENT` during its own async `act`,
// so mirror that flag around the flush and restore it immediately.
notifyManager.setBatchNotifyFunction((callback) => {
  const globalEnv = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const previous = globalEnv.IS_REACT_ACT_ENVIRONMENT;
  globalEnv.IS_REACT_ACT_ENVIRONMENT = true;
  try {
    reactAct(() => {
      callback();
    });
  } finally {
    globalEnv.IS_REACT_ACT_ENVIRONMENT = previous;
  }
});

// Track TanStack Query timers (stale/GC timeouts) so leftover cache timers
// never keep Jest open after a test file finishes, while still delegating to
// global timers so `jest.useFakeTimers()` tests keep working.
const activeTimeouts = new Set<ReturnType<typeof setTimeout>>();
const activeIntervals = new Set<ReturnType<typeof setInterval>>();

const unrefTimer = (timer: unknown) => {
  if (typeof timer === "object" && timer !== null && "unref" in timer && typeof timer.unref === "function") {
    timer.unref();
  }
};

timeoutManager.setTimeoutProvider({
  setTimeout: (callback, delay) => {
    const id = setTimeout(() => {
      activeTimeouts.delete(id);
      callback();
    }, delay);
    unrefTimer(id);
    activeTimeouts.add(id);
    return id as unknown as number;
  },
  clearTimeout: (timeoutId) => {
    if (timeoutId === undefined) return;
    const id = timeoutId as unknown as ReturnType<typeof setTimeout>;
    activeTimeouts.delete(id);
    clearTimeout(id);
  },
  setInterval: (callback, delay) => {
    const id = setInterval(callback, delay);
    unrefTimer(id);
    activeIntervals.add(id);
    return id as unknown as number;
  },
  clearInterval: (intervalId) => {
    if (intervalId === undefined) return;
    const id = intervalId as unknown as ReturnType<typeof setInterval>;
    activeIntervals.delete(id);
    clearInterval(id);
  },
});

afterEach(() => {
  for (const id of activeTimeouts) clearTimeout(id);
  activeTimeouts.clear();
  for (const id of activeIntervals) clearInterval(id);
  activeIntervals.clear();
});
