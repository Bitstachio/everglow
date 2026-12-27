export type Format = "heading" | "bold" | "italic" | "list" | "checklist" | "code" | "quote" | "link";

type Selection = { text: string; start: number; end: number };

/** Replace `from` to `to` with `insert`, then select `start` to `end`. */
export type Edit = { from: number; to: number; insert: string; start: number; end: number };

const wrappers = { bold: "**", italic: "_", code: "`" };
const prefixes = { heading: "## ", list: "- ", checklist: "- [ ] ", quote: "> " };

/** Around the selection. Pressed again, it takes the marks away. */
const wrap = ({ text, start, end }: Selection, mark: string): Edit => {
  const inside = text.slice(start, end);
  if (text.slice(start - mark.length, start) === mark && text.slice(end, end + mark.length) === mark) {
    const from = start - mark.length;
    return { from, to: end + mark.length, insert: inside, start: from, end: from + inside.length };
  }
  const at = start + mark.length;
  return { from: start, to: end, insert: `${mark}${inside}${mark}`, start: at, end: at + inside.length };
};

/** In front of every line that is selected, also when only a part of it is. */
const prefixLines = ({ text, start, end }: Selection, prefix: string): Edit => {
  const from = text.lastIndexOf("\n", start - 1) + 1;
  const nextLine = text.indexOf("\n", end);
  const to = nextLine === -1 ? text.length : nextLine;
  const lines = text.slice(from, to).split("\n");
  const isOn = lines.every((line) => line.startsWith(prefix));
  const insert = lines.map((line) => (isOn ? line.slice(prefix.length) : prefix + line)).join("\n");
  const after = from + insert.length;
  return { from, to, insert, start: lines.length > 1 ? from : after, end: after };
};

const link = ({ text, start, end }: Selection): Edit => {
  const address = "https://";
  const label = text.slice(start, end) || "text";
  const at = start + label.length + 3;
  return { from: start, to: end, insert: `[${label}](${address})`, start: at, end: at + address.length };
};

/** What a button of the toolbar does to the text. */
export const formatText = (format: Format, selection: Selection): Edit => {
  switch (format) {
    case "bold":
    case "italic":
    case "code":
      return wrap(selection, wrappers[format]);
    case "link":
      return link(selection);
    default:
      return prefixLines(selection, prefixes[format]);
  }
};
