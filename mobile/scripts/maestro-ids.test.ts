import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import report from "../locales/en/report.json";

const MOBILE = path.resolve(__dirname, "..");
const filesIn = (folder: string, keep: RegExp) =>
  readdirSync(path.join(MOBILE, folder), { recursive: true, encoding: "utf8" })
    .filter((file) => keep.test(file) && !file.includes(".test."))
    .map((file) => readFileSync(path.join(MOBILE, folder, file), "utf8"));

// The flows only run at night, or on a labelled pull request. A `testID` renamed or removed in the app fails here first.
test("every id the Maestro flows use is a testID in the app", () => {
  const flows = ["flows", "helpers"].flatMap((folder) => filesIn(`.maestro/${folder}`, /\.yaml$/)).join("\n");
  const app = ["app", "components", "features"].flatMap((folder) => filesIn(folder, /\.tsx?$/)).join("\n");
  const ids = [...flows.matchAll(/^\s*id: "([^"]+)"/gm)].flatMap(([, id]) => id.split("|"));
  // The iPhone's own share window has an id too.
  const testIds = new Set(["ActivityListView", ...[...app.matchAll(/\btestID(?:=|: )"([^"]+)"/g)].map(([, id]) => id)]);

  expect(ids.length).toBeGreaterThan(0);
  expect([...new Set(ids)].filter((id) => !testIds.has(id))).toEqual([]);
});

/** What the flows tap by its text, however it is written. A `text:` counts anywhere: too many are safer than one missed. */
const tapped = (flows: string): RegExp[] =>
  [...flows.matchAll(/\b(?:tapOn|text):[ \t]*(?:"([^"]+)"|'([^']+)'|([^\s"'{#][^\n#,}]*))/g)].map(
    ([, double, single, plain]) => new RegExp(`^(?:${(double ?? single ?? plain).trim().replace("(?i)", "")})$`, "i"),
  );

test.each([
  '- tapOn: "Spam"',
  "- tapOn: 'Spam'",
  "- tapOn: Spam",
  "- tapOn: Spam # the first reason",
  '- tapOn:\n    text: "Spam"',
  "- tapOn:\n    text: Spam",
  "- tapOn:\n    retryTapIfNoChange: true\n    text: Spam",
  "- tapOn: { retryTapIfNoChange: true, text: Spam }",
])("finds the text in %j", (flow) => {
  expect(tapped(flow).some((tap) => tap.test("Spam"))).toBe(true);
});

// A report on an organizer's photo goes to Everglow's safety team, and the event can't be deleted until they decide.
test("no Maestro flow sends a report", () => {
  const flows = ["flows", "helpers"].flatMap((folder) => filesIn(`.maestro/${folder}`, /\.yaml$/)).join("\n");
  const taps = tapped(flows);

  expect(taps.length).toBeGreaterThan(0);
  for (const button of ["Send report", "Send to Everglow", ...Object.values(report.reasons.photo)]) {
    expect(taps.filter((tap) => tap.test(button))).toEqual([]);
  }
});
