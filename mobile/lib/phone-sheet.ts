import { useSyncExternalStore } from "react";

let open = 0;
const listeners = new Set<() => void>();

const count = (change: 1 | -1) => {
  open += change;
  listeners.forEach((listener) => listener());
};

/**
 * Around anything the phone itself opens over one of our modals: the share
 * sheet today; a photo picker or a camera too, if one is ever opened from
 * inside a sheet. Told to close a modal then, an iPhone closes what lies on
 * top and leaves the modal standing, which React Native has emptied: a blank
 * screen over the app. `PageModal` waits until `show` has answered. An
 * `Alert` has a window of its own and doesn't need this.
 */
export const overModals = async <T>(show: () => Promise<T>): Promise<T> => {
  count(1);
  try {
    return await show();
  } finally {
    count(-1);
  }
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const useIsPhoneSheetOpen = () => useSyncExternalStore(subscribe, () => open > 0);
