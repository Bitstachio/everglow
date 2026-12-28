const PHOSPHOR = "phosphor-react-native";

/**
 * Loads each Phosphor icon from its own file. The package's root file loads all
 * 1,500 icons, and the app would run every one of them at launch. Source files
 * keep the plain `import { Plus } from "phosphor-react-native"`; this rewrites
 * it to `phosphor-react-native/src/icons/Plus`. A misspelt icon, or a form this
 * can't rewrite, fails the build rather than loading the whole set again.
 *
 * Keep it in this file: Metro notices changes here, not in a file it requires.
 */
const phosphorIconImports = ({ types: t }) => {
  const isRoot = (source) => source?.value === PHOSPHOR;
  const refuse = (path) => {
    throw path.buildCodeFrameError(`Import icons by name: import { Plus } from "${PHOSPHOR}".`);
  };

  return {
    name: "phosphor-icon-imports",
    visitor: {
      ImportDeclaration(path) {
        const { source, importKind, specifiers } = path.node;
        if (!isRoot(source) || importKind === "type") return;
        if (specifiers.length === 0 || !specifiers.every((specifier) => t.isImportSpecifier(specifier))) refuse(path);

        // Types have no icon file, and are gone from the bundle anyway.
        const types = specifiers.filter((specifier) => specifier.importKind === "type");
        const icons = specifiers.filter((specifier) => specifier.importKind !== "type");
        const imports = icons.map((icon) => {
          // `Plus` and its other name `PlusIcon` are both in icons/Plus.
          const file = (icon.imported.name ?? icon.imported.value).replace(/Icon$/, "");
          return t.importDeclaration([icon], t.stringLiteral(`${PHOSPHOR}/src/icons/${file}`));
        });
        if (types.length > 0) {
          imports.push(Object.assign(t.importDeclaration(types, source), { importKind: "type" }));
        }

        for (const icon of icons) path.scope.removeBinding(icon.local.name);
        for (const replaced of path.replaceWithMultiple(imports)) path.scope.registerDeclaration(replaced);
      },
      ExportNamedDeclaration(path) {
        if (isRoot(path.node.source) && path.node.exportKind !== "type") refuse(path);
      },
      ExportAllDeclaration(path) {
        if (isRoot(path.node.source) && path.node.exportKind !== "type") refuse(path);
      },
    },
  };
};

module.exports = function (api) {
  api.cache(true);
  return {
    presets: ["babel-preset-expo"],
    plugins: [phosphorIconImports, "react-native-reanimated/plugin"],
  };
};
