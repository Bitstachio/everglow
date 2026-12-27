import { readFileSync } from "node:fs";
import { join } from "node:path";

const manifest = readFileSync(join(__dirname, "../../copilot/api/manifest.yml"), "utf8");

describe("the deployed API's environment name", () => {
  // A wrong one isn't noticed at boot: the logs of one environment pass for the other's.
  it.each(["staging", "production"])("is %s in that environment", (name) => {
    const [, settings] = manifest.split(`\n  ${name}:\n`);
    const [ownSettings] = settings.split(/\n {2}\S/);
    expect(ownSettings).toContain(`\n      APP_ENV: ${name}\n`);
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
  });
});
