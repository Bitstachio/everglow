import { beforeEach, inject, vi } from "vitest";
import { withWorkDatabase } from "@/features/work/database";

vi.mock("@/lib/env", () => ({
  getEnv: () => ({
    APP_BASE_URL: "https://admin.example.com",
    AUTH0_SECRET: "0".repeat(64),
    // A test can put something between itself and the database.
    WORK_DATABASE_URL: process.env.WORK_DATABASE_URL ?? inject("workDatabaseUrl"),
  }),
}));

// The types, areas and labels stay: a migration made them, and the tests don't change them.
beforeEach(async () => {
  await withWorkDatabase((db) => db.$executeRaw`TRUNCATE "Member", "Project", "Issue" CASCADE`);
});

// What a package will stop allowing works today and breaks with its next version. Node only prints a warning about it, once,
// so it fails whichever test is running then.
process.on("warning", (warning) => {
  if (warning.name === "DeprecationWarning") throw warning;
});
