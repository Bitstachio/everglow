/** The changes to users, events, photos and reports. The issue tracker's own are its own business. */
const CHANGES = /^@\/features\/(?!work\/)[\w-]+\/actions$/;
const CHANGES_FILE = /(?:^|\/)features\/[\w-]+\/actions\.ts$/;

/**
 * Whether what is named here can only run from the onConfirm of a ConfirmDialog. When it is inside a named function,
 * everyone who names that function has to be in one, too.
 */
const isConfirmed = (identifier, sourceCode, seen = new Set()) => {
  for (let node = identifier.parent; node; node = node.parent) {
    if (node.type === "JSXAttribute")
      return node.name.name === "onConfirm" && node.parent.name.name === "ConfirmDialog";
    if (node.type === "VariableDeclarator") {
      if (seen.has(node)) return true;
      seen.add(node);
      const uses = sourceCode
        .getDeclaredVariables(node)
        .flatMap(({ references }) => references)
        .filter(({ init }) => !init);
      return uses.length > 0 && uses.every((use) => isConfirmed(use.identifier, sourceCode, seen));
    }
  }
  return false;
};

/**
 * Nothing changes for a user or in an event on the first click. It sees what a file names, so it can't see a change
 * sent another way, such as with fetch, or whether the dialog says the right thing.
 */
export const confirmChanges = {
  meta: {
    type: "problem",
    schema: [],
    messages: {
      unconfirmed: "'{{name}}' changes something for users. Call it only from the onConfirm of a ConfirmDialog.",
      misplaced: "Put server actions in features/<area>/actions.ts, where this rule can find them.",
      hidden: "Import '{{name}}' where its ConfirmDialog is, so that this rule can see it.",
    },
  },
  create: ({ sourceCode, filename, report }) => ({
    ImportDeclaration: (node) => {
      if (!CHANGES.test(node.source.value) || node.importKind === "type") return;
      sourceCode
        .getDeclaredVariables(node)
        .flatMap(({ references }) => references)
        .filter(({ identifier }) => !isConfirmed(identifier, sourceCode))
        .forEach(({ identifier }) =>
          report({ node: identifier, messageId: "unconfirmed", data: { name: identifier.name } }),
        );
    },
    ":matches(ExportNamedDeclaration, ExportAllDeclaration)[source]": (node) => {
      if (CHANGES.test(node.source.value)) report({ node, messageId: "hidden", data: { name: node.source.value } });
    },
    "ExpressionStatement[directive='use server']": (node) => {
      if (!CHANGES_FILE.test(filename)) report({ node, messageId: "misplaced" });
    },
  }),
};
