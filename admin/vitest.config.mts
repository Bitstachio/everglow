import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": import.meta.dirname,
      // The real one throws outside a Next.js server build.
      "server-only": `${import.meta.dirname}/node_modules/server-only/empty.js`,
    },
  },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          environment: "jsdom",
          include: ["**/*.test.{ts,tsx}"],
          exclude: ["node_modules/**", ".next/**", "**/*.db.test.ts"],
        },
      },
      {
        // Against a real Postgres. The files share one database, so they run one at a time.
        extends: true,
        test: {
          name: "database",
          environment: "node",
          include: ["**/*.db.test.ts"],
          exclude: ["node_modules/**", ".next/**"],
          globalSetup: "features/work/testing/global-setup.ts",
          setupFiles: "features/work/testing/setup.ts",
        },
      },
    ],
  },
});
