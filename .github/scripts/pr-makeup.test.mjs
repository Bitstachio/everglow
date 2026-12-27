import assert from "node:assert/strict";
import { test } from "node:test";

import { describe, kindOf, MARKER } from "./pr-makeup.mjs";

const file = (filename, additions = 0, deletions = 0) => ({ filename, additions, deletions });
const fullWarnings = (...files) => [...describe(files).matchAll(/⚠️ (.+)/g)].map((match) => match[1]);
/** What each warning is about, without what to check. */
const warnings = (...files) => fullWarnings(...files).map((warning) => warning.split(":")[0]);

const PATHS = {
  Generated: [
    "api/pnpm-lock.yaml",
    "landing/workers/waitlist/pnpm-lock.yaml",
    "infra/.terraform.lock.hcl",
    "api/openapi/openapi.json",
    "mobile/lib/api/generated/core/auth.gen.ts",
    "admin/lib/api/generated/types.gen.ts",
  ],
  Docs: ["AGENTS.md", "docs/moderation.md", "mobile/docs/testing.md", "api/openapi/README.md"],
  Tests: [
    "api/src/events/events.service.spec.ts",
    "api/test/db/helpers.ts",
    "api/src/prisma/testing/job-lock.mock.ts",
    "mobile/components/ui/button.test.tsx",
    "mobile/.maestro/flows/profile.yaml",
    "mobile/jest.config.js",
    "admin/features/reports/hold.test.tsx",
    "admin/testing/staff.ts",
    "admin/features/mcp/testing.ts",
    "admin/vitest.config.mts",
    ".github/scripts/pr-makeup.test.mjs",
  ],
  "API code": ["api/src/events/events.service.ts", "api/prisma/schema.prisma", "api/package.json"],
  "Mobile code": ["mobile/app/index.tsx", "mobile/locales/en/you.json"],
  "Admin code": ["admin/app/(staff)/layout.tsx", "admin/prisma/schema.prisma", "admin/proxy.ts"],
  Other: ["landing/src/app/page.tsx", "infra/main.tf", "functions/image-processor/src/keys.ts", ".gitignore"],
};

for (const [kind, paths] of Object.entries(PATHS)) {
  for (const path of paths) test(`${path} is ${kind}`, () => assert.equal(kindOf(path), kind));
}

test("the marker comes first, so the comment is found again", () => {
  assert.ok(describe([file("api/src/main.ts", 1)]).startsWith(MARKER));
});

test("says how many of the lines are app code", () => {
  const comment = describe([
    file("api/src/a.ts", 1000, 200),
    file("mobile/app/a.tsx", 3),
    file("admin/app/page.tsx", 40),
    file("api/src/a.spec.ts", 500),
    file("infra/main.tf", 7),
  ]);
  assert.match(comment, /### 1,243 of 1,750 changed lines are app code/);
});

test("says so when no app code changed", () => {
  assert.match(describe([file("docs/uploads.md", 1200, 45)]), /### No app code changed \(1,245 changed lines\)\n/);
  assert.match(describe([file("docs/uploads.md", 1)]), /### No app code changed \(1 changed line\)\n/);
});

test("draws only the kinds there are, largest first, each in its own color", () => {
  const color = (comment, slice) => JSON.parse(comment.match(/init: (.+)}%%/)[1]).themeVariables[`pie${slice}`];
  const testsFirst = describe([file("api/src/a.ts", 2), file("api/src/a.spec.ts", 8)]);
  const codeFirst = describe([file("api/src/a.ts", 8), file("api/src/a.spec.ts", 2)]);

  assert.match(testsFirst, /pie showData\n {4}"Tests" : 8\n {4}"API code" : 2\n```/);
  assert.match(codeFirst, /pie showData\n {4}"API code" : 8\n {4}"Tests" : 2\n```/);
  assert.equal(color(testsFirst, 1), color(codeFirst, 2));
  assert.notEqual(color(testsFirst, 1), color(testsFirst, 2));
});

test("a very small part is not shown as nothing", () => {
  assert.match(describe([file("api/src/a.ts", 1), file("api/src/a.spec.ts", 999)]), /\| API code \| 1 \| under 1% \|/);
});

test("only images: no pie", () => {
  const comment = describe([file("mobile/assets/images/icon.png")]);
  assert.match(comment, /### No lines changed, only files such as images\n/);
  assert.doesNotMatch(comment, /mermaid/);
});

test("a warning says what to check", () => {
  assert.deepEqual(
    fullWarnings(file("api/prisma/schema.prisma", 1), file("api/src/auth/a.ts", 20), file("infra/main.tf", 1)),
    [
      "Changes the database: check the schema and its migration",
      "Changes sign-in or permissions: check who gets access",
      "Changes infrastructure or GitHub workflows: check what it runs and what it can access",
      "Adds app code without tests",
    ],
  );
});

test("warns about the database", () => {
  assert.deepEqual(warnings(file("api/prisma/migrations/1_a/migration.sql", 3)), ["Changes the database"]);
  assert.deepEqual(warnings(file("api/prisma/schema.prisma", 3)), ["Changes the database"]);
  assert.deepEqual(warnings(file("admin/prisma/migrations/1_a/migration.sql", 3)), ["Changes the database"]);
});

test("warns about sign-in and permissions, not about their tests or the rate limit", () => {
  for (const path of [
    "api/src/casl/authorize.ts",
    "api/src/moderation/platform/platform-moderator.guard.ts",
    "mobile/lib/auth.ts",
    "admin/lib/auth/guard.ts",
    "admin/proxy.ts",
    "admin/app/mcp/route.ts",
    "admin/features/work/agent-key.ts",
  ]) {
    assert.deepEqual(warnings(file(path, 3)), ["Changes sign-in or permissions"], path);
  }
  assert.deepEqual(warnings(file("api/src/casl/authorize.spec.ts", 3)), []);
  assert.deepEqual(warnings(file("api/src/common/rate-limit/rate-limit.guard.ts", 3)), []);
  assert.deepEqual(warnings(file("mobile/lib/api/generated/core/auth.gen.ts", 3)), []);
});

test("warns about infrastructure and workflows", () => {
  for (const path of ["infra/main.tf", ".github/workflows/ci.yml", "api/Dockerfile", "api/render/staging.yaml"]) {
    assert.deepEqual(warnings(file(path, 3)), ["Changes infrastructure or GitHub workflows"], path);
  }
});

test("warns about app code that comes without tests", () => {
  const untested = ["Adds app code without tests"];
  assert.deepEqual(warnings(file("api/src/a.ts", 20)), untested);
  assert.deepEqual(warnings(file("admin/app/page.tsx", 20)), untested);
  assert.deepEqual(warnings(file("api/src/a.ts", 20), file("api/src/b.spec.ts", 0, 30)), untested);
  assert.deepEqual(warnings(file("api/src/a.ts", 20), file("api/src/a.spec.ts", 1)), []);
  assert.deepEqual(warnings(file("api/src/a.ts", 19)), []);
  assert.deepEqual(warnings(file("api/src/a.ts", 0, 200)), []);
  assert.deepEqual(warnings(file("mobile/locales/en/you.json", 60)), []);
});
