import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import prettier from "eslint-config-prettier";
import { defineConfig, globalIgnores } from "eslint/config";
import { confirmChanges } from "./eslint-rules/confirm-changes.mjs";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  prettier,
  globalIgnores([".next/**", "coverage/**", "next-env.d.ts", "lib/api/generated/**", "features/work/generated/**"]),
  {
    files: ["{app,components,features}/**/*.{ts,tsx}"],
    ignores: ["**/*.test.{ts,tsx}"],
    plugins: { everglow: { rules: { "confirm-changes": confirmChanges } } },
    rules: { "everglow/confirm-changes": "error" },
  },
  {
    rules: {
      "func-style": ["error", "expression"],
      "prefer-arrow-callback": "error",
      // An underscore says a value is there on purpose and not used.
      "@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "no-restricted-syntax": [
        "error",
        // A class constructor can't be an arrow function.
        {
          selector: ":not(MethodDefinition[kind='constructor']) > FunctionExpression",
          message: "Use an arrow function instead of the function keyword.",
        },
      ],
    },
  },
]);

export default eslintConfig;
