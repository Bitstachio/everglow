// Deploys one commit to a Render service and waits until it is live there.
// Used by deploy-api-staging.yml. Environment: RENDER_DEPLOY_HOOK_URL, RENDER_API_KEY, GITHUB_SHA.
//
// The hook starts the deploy: it can do nothing else, and only for its own service. It can't say how the
// deploy ends, so a key that may only read deploys asks for that.
// https://render.com/docs/deploy-hooks and https://api-docs.render.com/reference/retrieve-deploy
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";

const POLL_MS = 10_000;
const ANSWER_MS = 30_000;
/** Render gives up on a new copy that isn't healthy after 15 minutes, and the build comes before that. */
const GIVE_UP_AFTER_MS = 30 * 60_000;
/** The statuses a deploy never leaves for "live". "deactivated" was live, and another deploy replaced it. */
const ENDED = ["build_failed", "pre_deploy_failed", "update_failed", "canceled", "deactivated"];

/** The service's id from its hook address. No message here repeats the address: it is a secret. */
export const serviceOf = (hook) => {
  const [, service] = /^https:\/\/api\.render\.com\/deploy\/(srv-[a-z0-9]+)\?key=./.exec(hook) ?? [];
  if (!service)
    throw new Error("RENDER_DEPLOY_HOOK_URL is not a deploy hook address (https://api.render.com/deploy/srv-…?key=…).");
  return service;
};

export const deploy = async ({
  hook,
  key,
  commit,
  request = fetch,
  wait = sleep,
  now = Date.now,
  log = console.log,
}) => {
  const deploys = `https://api.render.com/v1/services/${serviceOf(hook)}/deploys`;

  /** What Render's API answers, or undefined when it has a moment of trouble. */
  const read = async (url) => {
    const headers = { Accept: "application/json", Authorization: `Bearer ${key}` };
    const response = await request(url, { headers, signal: AbortSignal.timeout(ANSWER_MS) }).catch(() => undefined);
    if (!response || response.status === 429 || response.status >= 500) return undefined;
    if (!response.ok) {
      throw new Error(
        `Render's API answered ${response.status}: check that RENDER_API_KEY may read this service's deploys.`,
      );
    }
    return response.json();
  };
  const latest = async () => (await read(`${deploys}?limit=20`))?.map((entry) => entry.deploy);

  // Before the deploy starts: it shows that the key works, and which deploys aren't ours.
  const earlier = await latest();
  if (!earlier) throw new Error("Render's API doesn't answer, so no deploy was started.");

  const url = new URL(hook);
  url.searchParams.set("ref", commit);
  const started = await request(url, { method: "POST", signal: AbortSignal.timeout(ANSWER_MS) }).catch(() => undefined);
  if (!started?.ok)
    throw new Error(`Render didn't start the deploy: its hook answered ${started?.status ?? "nothing"}.`);

  // 202: another deploy is running, and ours starts after it. Render names it only in the list.
  let id = started.status === 202 ? undefined : (await started.json()).deploy.id;
  log(id ? `Started deploy ${id}.` : "Waiting for another deploy to end first.");

  let status;
  for (const end = now() + GIVE_UP_AFTER_MS; now() < end; await wait(POLL_MS)) {
    id ??= (await latest())?.find((one) => one.commit?.id === commit && !earlier.some((old) => old.id === one.id))?.id;
    const current = id && (await read(`${deploys}/${id}`));
    if (!current) continue;
    if (current.status !== status) log(`Deploy ${id}: ${current.status}`);
    status = current.status;
    if (ENDED.includes(status)) throw new Error(`Deploy ${id} ended as ${status}. Its log is in Render's dashboard.`);
    if (status !== "live") continue;
    if (current.commit?.id !== commit)
      throw new Error(`Deploy ${id} is live with ${current.commit?.id}, not ${commit}.`);
    log(`${commit} is live.`);
    return;
  }
  throw new Error(
    `${commit} wasn't live after ${GIVE_UP_AFTER_MS / 60_000} minutes. Last status: ${status ?? "none"}.`,
  );
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { RENDER_DEPLOY_HOOK_URL: hook = "", RENDER_API_KEY: key = "", GITHUB_SHA: commit = "" } = process.env;
  await deploy({ hook, key, commit }).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
