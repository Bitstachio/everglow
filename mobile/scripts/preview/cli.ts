import { existsSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import { withBrowser } from "./app";
import { BUILD, build, PREVIEW } from "./build";
import { run, type Scenario, type Side } from "./record";
import { smoke } from "./smoke";

// See docs/preview.md.
const USAGE = `pnpm preview build                    build this checkout for the preview
pnpm preview shot <route>             one picture, such as /events/event-1/invite
pnpm preview run <scenario.ts>        the pictures and the video of a scenario
pnpm preview smoke [flow]             builds, then runs the phone tests' flows in a hidden Chrome

  --signed-out        with shot: nobody is signed in
  --before <folder>   run the same on another checkout's mobile folder, for a before and after`;

const main = async () => {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { "signed-out": { type: "boolean" }, before: { type: "string" } },
  });
  const [command, target] = positionals;
  if (command === "build") return build();
  if (command === "smoke") {
    build();
    return smoke(target);
  }
  if (!target || (command !== "shot" && command !== "run")) throw new Error(USAGE);

  const sides: Side[] = values.before
    ? [
        { label: "Before", build: path.resolve(values.before, ".preview/build") },
        { label: "After", build: BUILD },
      ]
    : [{ label: "", build: BUILD }];
  for (const side of sides) {
    if (!existsSync(path.join(side.build, "index.html"))) {
      throw new Error(`No build in ${side.build}. Run "pnpm preview build" in that checkout first.`);
    }
  }

  let name = path.parse(target).name;
  let scenario: Scenario;
  if (command === "run") {
    scenario = ((await import(path.resolve(target))) as { default: Scenario }).default;
  } else {
    name = target.replace(/^\//, "").replaceAll(/[^\w-]+/g, "-") || "home";
    scenario = {
      signedIn: !values["signed-out"],
      path: target,
      setup: async (app) => {
        await app.pause(500);
        await app.picture(name);
      },
    };
  }
  const out = path.join(PREVIEW, "out", name);
  await withBrowser((browser) => run(browser, scenario, sides, out));
  console.log(`Saved in ${out}`);
};

// tsx keeps its compiler running after it loads a scenario, so the command has to end by itself.
main().then(
  () => process.exit(0),
  (error: Error) => {
    console.error(error.message);
    process.exit(1);
  },
);
