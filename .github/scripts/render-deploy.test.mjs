import assert from "node:assert/strict";
import { test } from "node:test";

import { deploy, serviceOf } from "./render-deploy.mjs";

const COMMIT = "a".repeat(40);
const OTHER = "b".repeat(40);
const HOOK = "https://api.render.com/deploy/srv-abc123?key=hook-secret";
const API = "https://api.render.com/v1/services/srv-abc123/deploys";

const answer = (status, body) => new Response(body === undefined ? null : JSON.stringify(body), { status });
const list = (...deploys) =>
  answer(
    200,
    deploys.map((one) => ({ deploy: one, cursor: "c" })),
  );
const one = (status, commit = COMMIT, id = "dep-new") => ({ id, status, commit: { id: commit } });

/** Runs a deploy against these answers, in order. An Error among them is a request that got no answer. */
const run = async (...answers) => {
  const requests = [];
  const lines = [];
  let clock = 0;
  const result = await deploy({
    hook: HOOK,
    key: "api-secret",
    commit: COMMIT,
    request: async (url, options = {}) => {
      requests.push({ url: String(url), method: options.method ?? "GET", auth: options.headers?.Authorization });
      const next = answers.length > 1 ? answers.shift() : answers[0];
      if (next instanceof Error) throw next;
      return next.clone();
    },
    wait: async (ms) => void (clock += ms),
    now: () => clock,
    log: (line) => lines.push(line),
  }).catch((error) => error);
  return { error: result?.message, requests, lines };
};

test("starts the commit's deploy with the hook, and ends once it is live", async () => {
  const { error, requests, lines } = await run(
    list(one("live", OTHER, "dep-old")),
    answer(200, { deploy: { id: "dep-new" } }),
    answer(200, one("build_in_progress")),
    answer(200, one("update_in_progress")),
    answer(200, one("live")),
  );
  assert.equal(error, undefined);
  assert.deepEqual(requests.slice(0, 3), [
    { url: `${API}?limit=20`, method: "GET", auth: "Bearer api-secret" },
    { url: `${HOOK}&ref=${COMMIT}`, method: "POST", auth: undefined },
    { url: `${API}/dep-new`, method: "GET", auth: "Bearer api-secret" },
  ]);
  assert.equal(lines.at(-1), `${COMMIT} is live.`);
});

for (const status of ["build_failed", "pre_deploy_failed", "update_failed", "canceled", "deactivated"]) {
  test(`fails when the deploy ends as ${status}`, async () => {
    const { error } = await run(list(), answer(200, { deploy: { id: "dep-new" } }), answer(200, one(status)));
    assert.match(error, new RegExp(`dep-new ended as ${status}`));
  });
}

test("fails when another commit is live instead", async () => {
  const { error } = await run(list(), answer(200, { deploy: { id: "dep-new" } }), answer(200, one("live", OTHER)));
  assert.match(error, /not a{40}/);
});

test("behind another deploy, finds its own in the list and not an earlier one of the same commit", async () => {
  const before = one("live", COMMIT, "dep-old");
  const running = one("build_in_progress", OTHER, "dep-running");
  const { error, requests } = await run(
    list(running, before),
    answer(202),
    list(running, before),
    list(one("queued"), running, before),
    answer(200, one("live")),
  );
  assert.equal(error, undefined);
  assert.equal(requests.at(-1).url, `${API}/dep-new`);
});

test("keeps asking when Render's API has a moment of trouble", async () => {
  const { error } = await run(
    list(),
    answer(200, { deploy: { id: "dep-new" } }),
    new TypeError("fetch failed"),
    answer(503),
    answer(429),
    answer(200, one("live")),
  );
  assert.equal(error, undefined);
});

test("starts nothing when the key can't read deploys", async () => {
  const { error, requests } = await run(answer(403));
  assert.match(error, /answered 403: check that RENDER_API_KEY/);
  assert.equal(requests.length, 1);
});

test("fails when the hook refuses, without repeating its address", async () => {
  const { error } = await run(list(), answer(404));
  assert.match(error, /hook answered 404/);
  assert.doesNotMatch(error, /secret/);
});

test("gives up on a deploy that never ends", async () => {
  const { error } = await run(
    list(),
    answer(200, { deploy: { id: "dep-new" } }),
    answer(200, one("build_in_progress")),
  );
  assert.match(error, /wasn't live after 30 minutes. Last status: build_in_progress/);
});

test("reads the service from the hook, and refuses another address without repeating it", () => {
  assert.equal(serviceOf(HOOK), "srv-abc123");
  for (const wrong of [
    "",
    "https://example.com/deploy/srv-abc123?key=secret",
    "https://api.render.com/deploy/srv-abc123",
  ]) {
    assert.throws(
      () => serviceOf(wrong),
      (error) => /not a deploy hook/.test(error.message) && !/secret/.test(error.message),
    );
  }
});
