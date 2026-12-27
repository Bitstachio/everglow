import { fireEvent, screen } from "@testing-library/react";

const setOpen = (isOpen: boolean) => document.querySelectorAll("dialog").forEach((dialog) => (dialog.open = isOpen));

/**
 * The tests' DOM has the dialog element, but not what opens and closes it. This is enough for one at a time; a real
 * browser has to check the rest.
 */
export const stubDialog = () => {
  // Nothing has a size here, so nothing ever changes it.
  window.ResizeObserver ??= class {
    observe = () => {};
    unobserve = () => {};
    disconnect = () => {};
  };
  Object.assign(HTMLDialogElement.prototype, { showModal: () => setOpen(true), close: () => setOpen(false) });
  // A dialog ignores the second click of a double click. Here every look at the clock is a second later.
  const now = Date.now;
  let seconds = 0;
  Date.now = () => now() + 1000 * ++seconds;
};

/** What someone types before a dialog does what can't be undone. */
export const typeWord = (word: string) =>
  fireEvent.change(screen.getByRole("textbox", { name: /^Type “/ }), { target: { value: word } });
