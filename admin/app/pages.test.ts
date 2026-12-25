// @vitest-environment node
import { globSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * A layout can't protect its pages, so every page has to start with its own check, and a forgotten one would look fine
 * to everyone who tests it signed in as staff.
 */
describe.each([
  ["(staff)", "requireStaff"],
  ["(work)", "requireWork"],
])("pages in %s", (group, check) => {
  const pages = globSync(`app/${group}/**/page.tsx`);

  it("exist", () => expect(pages).not.toHaveLength(0));

  it.each(pages)(`%s starts with ${check}()`, (page) => {
    const body = readFileSync(page, "utf8").split(/^const \w+Page = async \(.*\) => \{\n/m)[1];
    expect(body?.trimStart().split("\n")[0]).toMatch(new RegExp(`^(const .+ = )?await ${check}\\(\\);$`));
  });
});
