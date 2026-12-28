const sections = (...names: string[]) => names.map((name) => `## ${name}\n`).join("\n\n");

/**
 * What each type of issue should say, as in Everglow's .context/linear-issue-generator.md. By name, because the team can
 * add a type of its own: that one starts empty.
 */
const templates = new Map([
  [
    "Feature",
    `${sections("Problem", "Goal", "Proposed approach", "Things to watch")}\n\n## Acceptance criteria\n- [ ] \n\n## Out of scope\n- `,
  ],
  ["Improvement", `${sections("Current behavior", "Proposed change", "Why now")}\n\n## Acceptance criteria\n- [ ] `],
  [
    "Bug",
    "## What happens\n\n\n## What should happen\n\n\n## Steps to reproduce\n1. \n\n## Environment\n\n\n## Impact\n\n\n## Acceptance criteria\n- [ ] Fixed\n- [ ] A test covers it",
  ],
  ["Chore", `${sections("What", "Why")}\n\n## Done when\n- [ ] `],
]);

export const templateFor = (typeName: string | undefined) => templates.get(typeName ?? "") ?? "";

/** Nobody has written in it yet, so another type may put its own template there. */
export const isUntouched = (description: string) =>
  description.trim() === "" || [...templates.values()].includes(description);
