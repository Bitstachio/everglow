"use client";

import { type KeyboardEvent, type ReactNode, useId, useRef, useState } from "react";
import { type Edit, type Format, formatText } from "@/components/editor/format-text";
import { FormatToolbar } from "@/components/editor/format-toolbar";
import { suggestPeople, type Suggestion } from "@/components/editor/suggest";

type MarkdownEditorProps = {
  label: string;
  /** Screen readers only, when the place already says what the text is. */
  isLabelHidden?: boolean;
  value: string;
  onChange: (value: string) => void;
  /** Who can be mentioned with an @. */
  people: Suggestion[];
  placeholder?: string;
  /** How many lines it starts with. It grows with the text. */
  rows?: number;
  maxLength: number;
  /** Why the text couldn't be saved. */
  error?: string;
  /** Buttons at the end of the line under the text. */
  actions?: ReactNode;
};

/**
 * Puts it in as if it had been typed, so that undo takes it back. The command for that is old and has no successor;
 * where it is missing, the change is made without undo.
 */
const apply = (area: HTMLTextAreaElement, { from, to, insert, start, end }: Edit) => {
  area.focus();
  area.setSelectionRange(from, to);
  const isTyped = document.execCommand?.(insert ? "insertText" : "delete", false, insert);
  if (!isTyped) {
    area.setRangeText(insert, from, to, "end");
    area.dispatchEvent(new Event("input", { bubbles: true }));
  }
  area.setSelectionRange(start, end);
};

/** A text with formatting. What is written is the Markdown itself, so nothing is changed on the way to saving it. */
export const MarkdownEditor = ({
  label,
  isLabelHidden = false,
  value,
  onChange,
  people,
  placeholder,
  rows = 4,
  maxLength,
  error,
  actions,
}: MarkdownEditorProps) => {
  const id = useId();
  const area = useRef<HTMLTextAreaElement>(null);
  /** Where the cursor is, while a list of people may be open. */
  const [cursor, setCursor] = useState<number | null>(null);
  const [active, setActive] = useState(0);
  const suggested = cursor === null ? null : suggestPeople(people, value, cursor);
  const current = suggested && Math.min(active, suggested.matches.length - 1);

  const format = (kind: Format) => {
    if (!area.current) return;
    const { value: text, selectionStart: start, selectionEnd: end } = area.current;
    apply(area.current, formatText(kind, { text, start, end }));
  };

  const choose = ({ handle }: Suggestion) => {
    if (!area.current || !suggested || cursor === null) return;
    const end = suggested.from + handle.length + 1;
    apply(area.current, { from: suggested.from, to: cursor, insert: `${handle} `, start: end, end });
    setCursor(null);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter also ends a word being composed, such as in Japanese.
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
      return;
    }
    if (!suggested || current === null) return;
    const count = suggested.matches.length;
    if (event.key === "ArrowDown") setActive((current + 1) % count);
    else if (event.key === "ArrowUp") setActive((current + count - 1) % count);
    else if (event.key === "Enter" || event.key === "Tab") choose(suggested.matches[current]!);
    else if (event.key === "Escape") setCursor(null);
    else return;
    event.preventDefault();
  };

  return (
    <div className="flex min-w-0 flex-col gap-1.5 text-sm">
      <label htmlFor={id} className={isLabelHidden ? "sr-only" : "font-medium"}>
        {label}
      </label>
      <div className="rounded-table border border-gray-700 has-[textarea:focus-visible]:outline-2 has-[textarea:focus-visible]:outline-offset-2 has-[textarea:focus-visible]:outline-focus">
        <FormatToolbar controls={id} onFormat={format} />
        <textarea
          ref={area}
          id={id}
          value={value}
          rows={rows}
          maxLength={maxLength}
          placeholder={placeholder}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-help ${id}-error` : `${id}-help`}
          aria-autocomplete="list"
          aria-controls={suggested ? `${id}-people` : undefined}
          aria-activedescendant={suggested ? `${id}-person-${current}` : undefined}
          onChange={(event) => {
            onChange(event.target.value);
            setCursor(event.target.selectionEnd);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
          onBlur={() => setCursor(null)}
          onClick={() => setCursor(null)}
          className="block field-sizing-content max-h-[70vh] w-full min-w-0 resize-y bg-transparent p-4 wrap-anywhere text-gray-1000 outline-none placeholder:text-gray-900"
        />
        {suggested && (
          <ul
            id={`${id}-people`}
            role="listbox"
            aria-label="People to Mention"
            className="border-t border-gray-400 p-1.5"
          >
            {suggested.matches.map((person, index) => (
              <li
                key={person.handle}
                id={`${id}-person-${index}`}
                role="option"
                aria-selected={index === current}
                // Before the text loses the focus, which would close the list.
                onMouseDown={(event) => {
                  event.preventDefault();
                  choose(person);
                }}
                className="flex min-h-9 cursor-pointer items-center gap-2 rounded-control px-2.5 py-1.5 hover:bg-gray-100 aria-selected:bg-gray-100 pointer-coarse:min-h-11"
              >
                <span className="font-medium">{person.name}</span>
                <span className="text-gray-900">@{person.handle}</span>
              </li>
            ))}
          </ul>
        )}
        <div className="flex min-h-12 flex-wrap items-center justify-between gap-2 border-t border-gray-400 py-2 pr-2 pl-4">
          <span id={`${id}-help`} className="text-[13px] text-gray-900">
            Formatting is saved as Markdown.
          </span>
          {actions}
        </div>
      </div>
      {error && (
        <p id={`${id}-error`} className="text-[13px] leading-4.5 text-red-900">
          {error}
        </p>
      )}
    </div>
  );
};
