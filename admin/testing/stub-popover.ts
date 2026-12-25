import { act, fireEvent } from "@testing-library/react";

let open: HTMLElement | null = null;
let openedFrom: HTMLElement | null = null;

const tell = (panel: HTMLElement, type: "beforetoggle" | "toggle", newState: "open" | "closed") =>
  panel.dispatchEvent(Object.assign(new Event(type), { newState }));

const close = () => {
  const panel = open;
  open = null;
  if (!panel?.isConnected) return;
  tell(panel, "beforetoggle", "closed");
  if (panel.contains(document.activeElement)) openedFrom?.focus();
  panel.style.display = "";
  tell(panel, "toggle", "closed");
};

const show = (panel: HTMLElement, button: HTMLElement) => {
  open = panel;
  openedFrom = button;
  tell(panel, "beforetoggle", "open");
  panel.style.display = "block";
  // Later, as in a browser: by then what is inside has been drawn.
  setTimeout(() => panel === open && tell(panel, "toggle", "open"));
};

/**
 * The tests' DOM has no popovers. This opens one at a time with its button, closes it, and takes the focus back, which
 * is what the menus need. A real browser has to check the rest: the place, Escape and a press elsewhere.
 */
export const stubPopover = () => {
  HTMLElement.prototype.hidePopover = close;
  Element.prototype.scrollIntoView = () => {};
  document.addEventListener("click", ({ target }) => {
    const button = target instanceof Element && target.closest<HTMLElement>("[popovertarget]");
    const panel = button && document.getElementById(button.getAttribute("popovertarget")!);
    if (!panel) return;
    const wasOpen = panel === open;
    close();
    if (!wasOpen) show(panel, button);
  });
};

/** Presses the button of a popover and waits until it is open. */
export const openPopover = async (button: HTMLElement) => {
  fireEvent.click(button);
  await act(async () => new Promise((resolve) => setTimeout(resolve)));
};
