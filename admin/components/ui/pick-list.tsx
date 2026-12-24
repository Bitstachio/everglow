"use client";

import { type KeyboardEvent, type ReactNode, type Ref, useEffect, useId, useRef, useState } from "react";
import { Icon } from "@/components/ui/icon";

export type PickOption = {
  value: string;
  /** In words: what is typed finds it, and a screen reader says it. */
  label: string;
  /** How it is drawn, when it is more than its words. */
  look?: ReactNode;
  /** Why it can't be picked. It is there because someone asked for it by name. */
  cannot?: string;
};

export type PickListProps = {
  /** What is being chosen, such as "Status". */
  label: string;
  options: PickOption[];
  chosen: string[];
  /** Several can be chosen. Picking one that is chosen takes it away. */
  isMultiple?: boolean;
  onPick: (value: string) => void;
  /**
   * For what is too much to list: finds options by what was typed, and the likeliest ones for "". Null when there was
   * no answer. `options` are then the chosen ones, and stand first.
   */
  find?: (text: string) => Promise<PickOption[] | null>;
  /** What can be typed, for a list with a search. */
  hint?: string;
};

/** A longer list than this gets a field to search it. */
const MOST_AT_A_GLANCE = 8;
/** Nobody types slower than this within a word. */
const TYPING_MS = 700;
const SEARCH_AFTER_MS = 200;

const matching = (options: PickOption[], text: string) => {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  return options.filter(({ label }) => words.every((word) => label.toLowerCase().includes(word)));
};

const withoutTwice = (options: PickOption[]) =>
  options.filter(({ value }, at) => options.findIndex((other) => other.value === value) === at);

/** What the server found for the text it was last asked for. */
const useFound = (find: PickListProps["find"], text: string) => {
  const [found, setFound] = useState<{ text: string; options: PickOption[] | null } | null>(null);
  const ask = useRef(find);

  useEffect(() => {
    ask.current = find;
  });
  useEffect(() => {
    if (!ask.current) return;
    let isLate = false;
    const timer = setTimeout(
      async () => {
        const options = (await ask.current?.(text).catch(() => null)) ?? null;
        if (!isLate) setFound({ text, options });
      },
      text ? SEARCH_AFTER_MS : 0,
    );
    return () => {
      isLate = true;
      clearTimeout(timer);
    };
  }, [text]);

  return found;
};

/**
 * The options of a PickMenu. One element has the focus all the time, the list or the search field above it, and points
 * at the option that Enter would pick.
 */
export const PickList = ({
  label,
  options,
  chosen,
  isMultiple = false,
  onPick,
  find,
  hint = "Search",
  focusRef,
  onLeave,
}: PickListProps & {
  focusRef: Ref<HTMLElement>;
  /** Tab was pressed, which goes on to what comes after the menu. */
  onLeave: () => void;
}) => {
  const id = useId();
  const [text, setText] = useState("");
  const [pointedAt, setPointedAt] = useState(chosen[0]);
  const typed = useRef({ letters: "", at: -TYPING_MS });
  // One that is taken away stays in the list until the menu closes, to be put back.
  const [first] = useState(options);
  const found = useFound(find, text.trim());
  const hasSearch = find !== undefined || options.length > MOST_AT_A_GLANCE;

  const shown = find
    ? withoutTwice([...(found?.text ? [] : first), ...(found?.options ?? [])])
    : matching(options, text);
  const pointed = Math.max(
    0,
    shown.findIndex(({ value }) => value === pointedAt),
  );
  /** The options still belong to what was typed before. */
  const isAsking = find !== undefined && found?.text !== text.trim();
  const optionId = (at: number) => `${id}-${at}`;

  const point = (at: number) => {
    setPointedAt(shown[at]?.value);
    document.getElementById(optionId(at))?.scrollIntoView({ block: "nearest" });
  };

  /** Goes to the next option that starts with what is typed. The same letter again goes on to the one after. */
  const pointByLetter = (letter: string, now: number) => {
    const letters = (now - typed.current.at < TYPING_MS ? typed.current.letters : "") + letter.toLowerCase();
    typed.current = { letters, at: now };
    const wanted = new Set(letters).size === 1 ? letters[0]! : letters;
    const start = wanted.length === 1 ? pointed + 1 : pointed;
    const inOrder = shown.map((_, step) => (start + step) % shown.length);
    const next = inOrder.find((at) => shown[at]!.label.toLowerCase().startsWith(wanted));
    if (next !== undefined) point(next);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const { key } = event;
    if (event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
    if (key === "Tab") return onLeave();
    const last = shown.length - 1;
    const isTyping = hasSearch || event.timeStamp - typed.current.at < TYPING_MS;
    if (key === "ArrowDown") point(pointed === last ? 0 : pointed + 1);
    else if (key === "ArrowUp") point(pointed === 0 ? last : pointed - 1);
    else if (key === "Home" && !hasSearch) point(0);
    else if (key === "End" && !hasSearch) point(last);
    else if (key === "Enter" || (key === " " && !isTyping)) {
      const option = shown[pointed];
      if (option && !option.cannot && !event.repeat && !(isAsking && text)) onPick(option.value);
    } else if (key.length === 1 && !hasSearch) pointByLetter(key, event.timeStamp);
    else return;
    event.preventDefault();
  };

  const control = {
    "aria-label": label,
    "aria-activedescendant": shown.length ? optionId(pointed) : undefined,
    onKeyDown,
  };
  const status = isAsking
    ? "Searching…"
    : found && !found.options
      ? "Couldn’t search. Type again, or reload the page."
      : shown.length
        ? null
        : "Nothing found";

  return (
    <>
      {hasSearch && (
        // Stays at the top while the options scroll, over the padding of the panel too.
        <div className="sticky -top-1.5 z-10 -mx-1.5 -mt-1.5 mb-1.5 flex items-center gap-2 border-b border-gray-400 bg-background px-4 text-gray-900">
          <Icon name="search" />
          <input
            ref={focusRef as Ref<HTMLInputElement>}
            role="combobox"
            aria-expanded="true"
            aria-autocomplete="list"
            aria-controls={`${id}-list`}
            value={text}
            onChange={({ target }) => {
              setText(target.value);
              setPointedAt(undefined);
            }}
            placeholder={hint}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            enterKeyHint="done"
            className="h-10 min-w-0 flex-1 bg-transparent text-gray-1000 outline-none placeholder:text-gray-900"
            {...control}
          />
        </div>
      )}
      <ul
        id={`${id}-list`}
        role="listbox"
        aria-label={label}
        aria-multiselectable={isMultiple || undefined}
        className="flex flex-col outline-none"
        {...(!hasSearch && { ref: focusRef as Ref<HTMLUListElement>, tabIndex: 0, ...control })}
      >
        {shown.map(({ value, label: name, look, cannot }, at) => (
          <li
            key={value}
            id={optionId(at)}
            role="option"
            aria-label={cannot ? `${name}. ${cannot}` : name}
            aria-disabled={cannot !== undefined || undefined}
            aria-selected={chosen.includes(value)}
            data-pointed={at === pointed || undefined}
            onMouseMove={() => at !== pointed && setPointedAt(value)}
            // The focus stays where it is.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              setPointedAt(value);
              if (!cannot) onPick(value);
            }}
            className={`flex min-h-9 cursor-pointer items-center justify-between gap-3 rounded-control px-2.5 py-1.5 aria-disabled:cursor-default aria-disabled:text-gray-900 aria-selected:font-medium data-pointed:bg-gray-100 pointer-coarse:min-h-11 ${hasSearch ? "scroll-mt-12" : ""}`}
          >
            <span className="min-w-0 wrap-anywhere">
              {look ?? name}
              {cannot && <span className="block text-[13px] leading-4.5">{cannot}</span>}
            </span>
            {/* Room for the check is always there, so that nothing moves when it comes. */}
            <span className="flex size-4 flex-none">{chosen.includes(value) && <Icon name="check" />}</span>
          </li>
        ))}
      </ul>
      <p role="status" className="px-2.5 text-gray-900 not-empty:py-2">
        {status}
      </p>
    </>
  );
};
