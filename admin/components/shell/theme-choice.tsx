"use client";

import { useId, useRef, useState, useSyncExternalStore } from "react";
import { readTheme, type Theme, THEME_PATH, themeAttribute, themes } from "@/lib/theme";

const labels: Record<Theme, string> = { system: "System", light: "Light", dark: "Dark" };

const showTheme = (theme: Theme) => {
  const attribute = themeAttribute(theme);
  if (attribute) document.documentElement.dataset.theme = attribute;
  else delete document.documentElement.dataset.theme;
};

/** The page itself says which theme it is in, so nothing here can disagree with it. */
const useTheme = () =>
  useSyncExternalStore(
    (onChange) => {
      const observer = new MutationObserver(onChange);
      observer.observe(document.documentElement, { attributeFilter: ["data-theme"] });
      return () => observer.disconnect();
    },
    () => readTheme(document.documentElement.dataset.theme),
    () => "system" as const,
  );

/** Changes the colors at once, without loading anything again. */
export const ThemeChoice = () => {
  const theme = useTheme();
  const name = useId();
  const [isUnsaved, setIsUnsaved] = useState(false);
  const saving = useRef<AbortController>(null);

  const choose = async (next: Theme) => {
    showTheme(next);
    setIsUnsaved(false);
    // The arrow keys go through the choices one by one, and only the last one may count.
    saving.current?.abort();
    const controller = new AbortController();
    saving.current = controller;
    const isSaved = await fetch(THEME_PATH, { method: "POST", body: next, signal: controller.signal }).then(
      ({ ok }) => ok,
      () => false,
    );
    if (!isSaved && !controller.signal.aborted) setIsUnsaved(true);
  };

  return (
    <fieldset className="flex min-w-0 flex-col">
      <legend className="px-1 pb-1.5 text-[13px] leading-4.5 text-gray-900">Theme</legend>
      <div className="flex gap-1.5">
        {themes.map((value) => (
          <label
            key={value}
            className="flex h-8 flex-1 cursor-pointer items-center justify-center rounded-control border border-gray-400 text-[13px] font-medium hover:bg-gray-100 has-checked:border-gray-1000 has-checked:bg-gray-200 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus pointer-coarse:h-11"
          >
            <input
              type="radio"
              name={name}
              value={value}
              checked={theme === value}
              onChange={() => choose(value)}
              className="sr-only"
            />
            {labels[value]}
          </label>
        ))}
      </div>
      {isUnsaved && (
        <p role="alert" className="px-1 pt-1.5 text-[13px] leading-4.5 text-red-900">
          This couldn’t be saved. It lasts until you reload the page.
        </p>
      )}
    </fieldset>
  );
};
