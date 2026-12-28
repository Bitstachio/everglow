import { transformSync } from "@babel/core";

/** The packages a file imports once the app's Babel config has run on it. */
const importsOf = (code: string) => {
  const output = transformSync(code, {
    filename: "example.tsx",
    configFile: "./babel.config.js",
  });
  return [...(output?.code ?? "").matchAll(/(?:require\(|from )"(phosphor-react-native[^"]*)"/g)].map(
    (match) => match[1],
  );
};

test("loads each icon from its own file, not the whole set", () => {
  expect(
    importsOf(`
      import { Image as Picture, PlusIcon, type Icon } from "phosphor-react-native";
      export const icons: Icon[] = [Picture, PlusIcon];
    `),
  ).toEqual(["phosphor-react-native/src/icons/Image", "phosphor-react-native/src/icons/Plus"]);
});

test("drops a types-only import", () => {
  expect(
    importsOf(`import type { Icon } from "phosphor-react-native"; export const icon = null as Icon | null;`),
  ).toEqual([]);
  expect(
    importsOf(`import { type Icon } from "phosphor-react-native"; export const icon = null as Icon | null;`),
  ).toEqual([]);
});

test.each([
  `import * as Icons from "phosphor-react-native"; export const icon = Icons.Plus;`,
  `import Icons from "phosphor-react-native"; export const icon = Icons;`,
  `export { Plus } from "phosphor-react-native";`,
  `export * from "phosphor-react-native";`,
])("refuses what would load the whole set: %s", (code) => {
  expect(() => importsOf(code)).toThrow("Import icons by name");
});
