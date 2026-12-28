import { readFileSync } from "node:fs";
import { join } from "node:path";

const environments = ["staging", "production"];
const renderFile = (environment: string) => readFileSync(join(__dirname, `../../render/${environment}.yaml`), "utf8");

describe("the deployed API's environment name", () => {
  // A wrong one isn't noticed at boot: the logs of one environment pass for the other's.
  it.each(environments)("is %s in that environment", (name) => {
    expect(renderFile(name)).toContain(`\n      - key: APP_ENV\n        value: ${name}\n`);
  });
});

describe("the deployed API's secrets", () => {
  // Leaving one out isn't always noticed at boot: account deletion is refused instead. And a value
  // in the file would be public, as the repository is.
  it.each([
    "DATABASE_URL",
    "AWS_ACCESS_KEY_ID",
    "AWS_SECRET_ACCESS_KEY",
    "AUTH0_MANAGEMENT_CLIENT_ID",
    "AUTH0_MANAGEMENT_CLIENT_SECRET",
    "AUTH0_ADMIN_CLIENT_ID",
    "APPLE_SIWA_TEAM_ID",
    "APPLE_SIWA_KEY_ID",
    "APPLE_SIWA_CLIENT_ID",
    "APPLE_SIWA_PRIVATE_KEY",
  ])("lists %s for each environment, without its value", (name) => {
    for (const environment of environments) {
      expect(renderFile(environment)).toContain(`\n      - key: ${name}\n        sync: false\n`);
    }
  });
});
