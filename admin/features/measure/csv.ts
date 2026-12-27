export type CsvValue = string | number | null;

/** A spreadsheet runs text that starts like this as a formula. An apostrophe in front keeps it text. */
const asText = (value: string) => (/^[=+\-@\t\r]/.test(value) ? `'${value}` : value);

/** Quoted only when it has to be. A number that doesn't exist stays empty, so a sheet can't add it up as 0. */
const field = (value: CsvValue) => {
  const text = typeof value === "string" ? asText(value) : String(value ?? "");
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

export const csvOf = (header: string[], rows: CsvValue[][]) =>
  [header, ...rows].map((row) => row.map(field).join(",")).join("\r\n") + "\r\n";
