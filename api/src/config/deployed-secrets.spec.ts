import { readFileSync } from "node:fs";
import { join } from "node:path";

const manifest = readFileSync(join(__dirname, "../../copilot/api/manifest.yml"), "utf8");
const renderFile = (environment: string) => readFileSync(join(__dirname, `../../render/${environment}.yaml`), "utf8");

describe("the deployed API's environment name", () => {
  // A wrong one isn't noticed at boot: the logs of one environment pass for the other's.
  it.each(["staging", "production"])("is %s in that environment", (name) => {
    const [, settings] = manifest.split(`\n  ${name}:\n`);
    const [ownSettings] = settings.split(/\n {2}\S/);
    expect(ownSettings).toContain(`\n      APP_ENV: ${name}\n`);
    expect(renderFile(name)).toContain(`\n      - key: APP_ENV\n        value: ${name}\n`);
  });
});

describe("the deployed API's secrets", () => {
  // Leaving one out isn't noticed at boot: account deletion is refused instead.
  it.each([
    "DATABASE_URL",
    "AUTH0_MANAGEMENT_CLIENT_ID",
    "AUTH0_MANAGEMENT_CLIENT_SECRET",
    "APPLE_SIWA_TEAM_ID",
    "APPLE_SIWA_KEY_ID",
    "APPLE_SIWA_CLIENT_ID",
    "APPLE_SIWA_PRIVATE_KEY",
  ])("gives each environment its own %s", (name) => {
    expect(manifest).toContain(
      `\n  ${name}: /copilot/\${COPILOT_APPLICATION_NAME}/\${COPILOT_ENVIRONMENT_NAME}/secrets/${name}\n`,
    );
    for (const environment of ["staging", "production"]) {
      expect(renderFile(environment)).toContain(`\n      - key: ${name}\n        sync: false\n`);
    }
  });

  // Render has no role to give the API, so it signs in to S3 with a key. The repository is public.
  it.each(["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY"])("keeps %s out of the Render files", (name) => {
    for (const environment of ["staging", "production"]) {
      expect(renderFile(environment)).toContain(`\n      - key: ${name}\n        sync: false\n`);
    }
  });
});
