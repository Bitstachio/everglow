"use client";

import { type KeyboardEvent, useState } from "react";
import type { Format } from "@/components/editor/format-text";
import { Icon, type IconName } from "@/components/ui/icon";

const tools: { format: Format; label: string; icon: IconName }[] = [
  { format: "heading", label: "Heading", icon: "heading" },
  { format: "bold", label: "Bold", icon: "bold" },
  { format: "italic", label: "Italic", icon: "italic" },
  { format: "list", label: "List", icon: "list" },
  { format: "checklist", label: "Checklist", icon: "issues" },
  { format: "code", label: "Code", icon: "code" },
  { format: "quote", label: "Quote", icon: "quote" },
  { format: "link", label: "Link", icon: "link" },
];

type FormatToolbarProps = {
  /** The id of the text it changes. */ controls: string;
  onFormat: (format: Format) => void;
};

/** One stop for the Tab key. The arrow keys move between the buttons, as in any toolbar. */
export const FormatToolbar = ({ controls, onFormat }: FormatToolbarProps) => {
  const [current, setCurrent] = useState(0);

  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const last = tools.length - 1;
    const to = {
      ArrowRight: current === last ? 0 : current + 1,
      ArrowLeft: current === 0 ? last : current - 1,
      Home: 0,
      End: last,
    }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    setCurrent(to);
    event.currentTarget.querySelectorAll("button")[to]?.focus();
  };

  return (
    <div
      role="toolbar"
      aria-label="Formatting"
      aria-controls={controls}
      onKeyDown={move}
      className="flex flex-wrap gap-0.5 border-b border-gray-400 p-1"
    >
      {tools.map(({ format, label, icon }, index) => (
        <button
          key={format}
          type="button"
          title={label}
          aria-label={label}
          tabIndex={index === current ? 0 : -1}
          onFocus={() => setCurrent(index)}
          onClick={() => onFormat(format)}
          className="flex size-8 cursor-pointer items-center justify-center rounded-control text-gray-900 hover:bg-gray-100 hover:text-gray-1000 pointer-coarse:size-11"
        >
          <Icon name={icon} />
        </button>
      ))}
    </div>
  );
};
