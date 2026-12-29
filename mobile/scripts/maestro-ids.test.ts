/** @jest-environment node */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

// Comes with Expo's Metro, so it isn't in package.json.
import { parseAllDocuments } from "yaml";

import report from "../locales/en/report.json";

const MOBILE = path.resolve(__dirname, "..");
const filesIn = (folder: string, keep: RegExp) =>
  readdirSync(path.join(MOBILE, folder), { recursive: true, encoding: "utf8" })
    .filter((file) => keep.test(file) && !file.includes(".test."))
    .map((file) => readFileSync(path.join(MOBILE, folder, file), "utf8"));

const parse = (flow: string): unknown[] =>
  parseAllDocuments(flow).map((part) => {
    if (part.errors.length > 0) throw part.errors[0];
    return part.toJS() as unknown;
  });
const flows = ["flows", "helpers"].flatMap((folder) => filesIn(`.maestro/${folder}`, /\.yaml$/)).flatMap(parse);

/** Everything under these keys, however deep. */
const under = (value: unknown, ...keys: string[]): unknown[] =>
  typeof value !== "object" || value === null
    ? []
    : Object.entries(value).flatMap(([key, inner]) => [
        ...(keys.includes(key) ? [inner as unknown] : []),
        ...under(inner, ...keys),
      ]);

/** What the flows tap: a text alone is the short form of `text:`. */
const tapsIn = (commands: unknown) =>
  under(commands, "tapOn", "doubleTapOn", "longPressOn").map((tap) => {
    const target = typeof tap === "object" ? tap : { text: tap };
    return { texts: under(target, "text").map(String), ids: under(target, "id").map(String) };
  });

const appIds = (folders: string[]) => {
  const code = folders.flatMap((folder) => filesIn(folder, /\.tsx?$/)).join("\n");
  return new Set([...code.matchAll(/\btestID(?:=|: )"([^"]+)"/g)].map(([, id]) => id));
};

// The flows only run at night, or on a labelled pull request. A `testID` renamed or removed in the app fails here first.
test("every id the Maestro flows use is a testID in the app", () => {
  const ids = under(flows, "id").flatMap((id) => String(id).split("|"));
  // The iPhone's own share window has an id too.
  const known = appIds(["app", "components", "features"]).add("ActivityListView");

  expect(ids.length).toBeGreaterThan(0);
  expect([...new Set(ids)].filter((id) => !known.has(id))).toEqual([]);
});

const REPORT_BUTTONS = ["Send report", "Send to Everglow", ...Object.values(report.reasons.photo)];

/** The taps that could send a report, or that don't say by a text or an id what they tap. */
const reportTaps = (commands: unknown) => {
  const reportIds = appIds(["features/moderation"]);
  return tapsIn(commands).filter(({ texts, ids }) => {
    if (texts.length + ids.length === 0 || ids.some((id) => reportIds.has(id))) return true;
    return texts.some((text) => {
      // The event's own name is the only text a flow makes up itself.
      const label = text.trim().replace("${output.rollName}", "Smoke-1").replace("(?i)", "");
      return label.includes("${") || REPORT_BUTTONS.some((button) => new RegExp(`^(?:${label})$`, "i").test(button));
    });
  });
};

test.each([
  '- tapOn: "Spam"',
  "- tapOn: 'Spam'",
  "- tapOn: Spam # the first reason",
  '- tapOn:\n    "Spam"',
  "- tapOn:\n    Spam",
  "- tapOn: >-\n    Spam",
  '- "tapOn": "Spam"',
  "- tapOn:\n    text: Spam",
  '- tapOn:\n    "text": "Spam"',
  "- tapOn:\n    text: >-\n      Spam",
  "- tapOn:\n    retryTapIfNoChange: true\n    text: Spam",
  "- tapOn: { retryTapIfNoChange: true, text: Spam }",
  "- doubleTapOn: Spam",
  "- longPressOn:\n    text: Spam",
  "- runFlow:\n    commands:\n      - tapOn: Spam",
  "- tapOn: ${output.reason}",
  "- tapOn:\n    point: 50%,50%",
  "- tapOn:\n    id: report-note",
])("finds a tap that could send a report in %j", (flow) => {
  expect(reportTaps(parse(flow))).toHaveLength(1);
});

// A report on an organizer's photo goes to Everglow's safety team, and the event can't be deleted until they decide.
test("no Maestro flow sends a report", () => {
  expect(tapsIn(flows).length).toBeGreaterThan(0);
  expect(reportTaps(flows)).toEqual([]);
});

type Command = { extendedWaitUntil?: { timeout?: number } };

/** The second of two waits in a row, where Maestro may have no time left for it. */
const waitsWithoutTime = (commands: unknown): unknown[] => {
  if (typeof commands !== "object" || commands === null) return [];
  const waits = Array.isArray(commands) ? (commands as Command[]).map((command) => command?.extendedWaitUntil) : [];
  return [
    ...waits.filter((wait, index) => {
      const before = waits[index - 1];
      return wait && before && (wait.timeout ?? 0) <= (before.timeout ?? 0);
    }),
    ...Object.values(commands).flatMap(waitsWithoutTime),
  ];
};

// Maestro counts a wait from the last tap, link or launch, so the first wait can use up the time of the second.
test("the second of two waits in a row has the longer timeout", () => {
  const twoWaits = (second: number) =>
    parse(`- tapOn: Open
- extendedWaitUntil: { visible: Home, timeout: 60000 }
- extendedWaitUntil: { notVisible: Loading, timeout: ${second} }`);

  expect(waitsWithoutTime(twoWaits(30000))).toHaveLength(1);
  expect(waitsWithoutTime(twoWaits(90000))).toEqual([]);
  expect(waitsWithoutTime(flows)).toEqual([]);
});
