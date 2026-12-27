// @vitest-environment node
import { Linter } from "eslint";
import { describe, expect, it } from "vitest";
import { confirmChanges } from "@/eslint-rules/confirm-changes.mjs";

const problems = (code: string, filename = "features/events/suspend-event.tsx") =>
  new Linter()
    .verify(
      code,
      {
        files: ["**/*.tsx", "**/*.ts"],
        plugins: { everglow: { rules: { "confirm-changes": confirmChanges as never } } },
        rules: { "everglow/confirm-changes": "error" },
        languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
      },
      filename,
    )
    .map(({ messageId, message }) => messageId ?? message);

const from = `import { suspend } from "@/features/events/actions";\n`;

describe("confirm-changes", () => {
  it.each([
    ["in the dialog", `export const A = () => <ConfirmDialog onConfirm={() => suspend({ id })} />;`],
    [
      "through a function of its own",
      `const run = async () => suspend(1); const A = () => <ConfirmDialog onConfirm={run} />;`,
    ],
    [
      "through two of them",
      `const send = (id) => suspend(id); const run = () => send(1); const A = () => <ConfirmDialog onConfirm={run} />;`,
    ],
  ])("accepts a change %s", (_name, code) => {
    expect(problems(from + code)).toEqual([]);
  });

  it.each([
    ["on a click", `export const A = () => <Button onClick={() => suspend(1)} />;`],
    ["as a form's action", `export const A = () => <form action={suspend} />;`],
    ["handed to another component", `export const A = () => <Row onSuspend={suspend} />;`],
    [
      "on a click inside the dialog",
      `export const A = () => <ConfirmDialog onConfirm={ok}><a onClick={suspend} /></ConfirmDialog>;`,
    ],
    ["in another dialog", `export const A = () => <Dialog onConfirm={suspend} />;`],
    [
      "while a component starts",
      `export const A = () => { useEffect(() => { suspend(1); }, []); return <ConfirmDialog />; };`,
    ],
    [
      "in a function that is also used elsewhere",
      `const run = () => suspend(1); const A = () => <><ConfirmDialog onConfirm={run} /><b onClick={run} /></>;`,
    ],
    ["in a function for other files", `export const run = () => suspend(1);`],
  ])("refuses a change %s", (_name, code) => {
    expect(problems(from + code)).toEqual(["unconfirmed"]);
  });

  it("refuses to pass changes on, or to hide them in another file", () => {
    expect(problems(`export { suspend } from "@/features/events/actions";`)).toEqual(["hidden"]);
    expect(problems(`"use server";`, "features/events/suspend.ts")).toEqual(["misplaced"]);
    expect(problems(`const act = async () => { "use server"; };`, "app/page.tsx")).toEqual(["misplaced"]);
    expect(problems(`"use server";`, "features/events/actions.ts")).toEqual([]);
  });

  it("leaves the issue tracker's own changes to it", () => {
    expect(
      problems(`import { move } from "@/features/work/actions"; export const A = () => <b onClick={move} />;`),
    ).toEqual([]);
  });
});
