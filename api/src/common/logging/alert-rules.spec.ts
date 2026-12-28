import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ALERT_EVENTS } from "./alert-events.constants";

const REPO = join(__dirname, "../../../..");
const RULES = join(REPO, "infra/new-relic/modules/environment");

const rules = readdirSync(RULES)
  .filter((file) => file.endsWith(".tf"))
  .map((file) => readFileSync(join(RULES, file), "utf8"))
  .join("\n");

/** The jobs in states.tf: their key, and the setting that switches an optional one on. */
const jobs = [...rules.matchAll(/^\s+"([a-z_.]+)"\s+= \{ every = .*$/gm)].map(([line, key]) => ({
  key,
  flag: /flag = "([A-Z_]+)"/.exec(line)?.[1],
}));

/** Every `'some.event'` in a query, and the two lines each job logs. */
const eventsWithRule = new Set([
  ...[...rules.matchAll(/'([a-z_]+(?:\.[a-z_]+)+)'/g)].map(([, event]) => event),
  ...jobs.flatMap(({ key }) => [`${key}.run_completed`, `${key}.run_failed`]),
]);

/**
 * The alert rules are Terraform in infra/new-relic, which knows nothing of the
 * API's code. A rule on an event that was renamed would never fire again.
 */
describe("alert rules in infra/new-relic", () => {
  const events: string[] = Object.values(ALERT_EVENTS);

  it("match only events the API logs", () => {
    expect([...eventsWithRule].filter((event) => !events.includes(event))).toEqual([]);
  });

  it("cover every event that must alert", () => {
    expect(events.filter((event) => !eventsWithRule.has(event))).toEqual([]);
  });

  it.each(["staging", "production"])("watch the optional jobs that run in %s", (environment) => {
    const blueprint = readFileSync(join(REPO, `api/render/${environment}.yaml`), "utf8");
    const running = jobs
      .filter(({ flag }) => flag && new RegExp(`key: ${flag}\\s+value: "true"`).test(blueprint))
      .map(({ key }) => key);

    const root = readFileSync(join(REPO, "infra/new-relic/main.tf"), "utf8");
    const block = root.slice(root.indexOf(`    ${environment} = {`));
    const watched = /optional_jobs\s*= \[(.*?)\]/s.exec(block)?.[1] ?? "missing";

    expect([...watched.matchAll(/"([a-z_.]+)"/g)].map(([, key]) => key).sort()).toEqual(running.sort());
  });
});
