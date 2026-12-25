import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import worker from "./index.ts";

/** The addresses the limiter was asked about, and whether it lets them through. */
let counted = [];
let allowed = true;

const env = {
  RESEND_API_KEY: "test-key",
  RESEND_SEGMENT_ID: "segment",
  ALLOWED_ORIGINS: "https://everglow.social",
  RATE_LIMITER: {
    limit: async ({ key }) => {
      counted.push(key);
      return { success: allowed };
    },
  },
};

const post = (body, settings = env) =>
  worker.fetch(
    new Request("https://waitlist.test", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://everglow.social",
        "CF-Connecting-IP": "203.0.113.7",
      },
      body,
    }),
    settings,
  );

const signUp = (email) => post(JSON.stringify({ email }));

/** What was sent to Resend. The real one is never called. */
let sent = [];
let answer = () => Response.json({ id: "contact" }, { status: 201 });

beforeEach(() => {
  counted = [];
  allowed = true;
  sent = [];
  answer = () => Response.json({ id: "contact" }, { status: 201 });
  mock.method(globalThis, "fetch", async (_url, init) => {
    sent.push(JSON.parse(init.body).email);
    return answer();
  });
});
afterEach(() => mock.restoreAll());

describe("the address", () => {
  const longest = `${"a".repeat(64)}@${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(57)}.com`;

  for (const email of [
    "jane@example.com",
    "Jane.O'Neil+party@mail.example.co.uk",
    "  jane@example.com  ",
    "1@2.ca",
    "jane@xn--bcher-kva.example",
    longest,
  ]) {
    it(`takes ${email.length > 60 ? `one of ${email.length} characters` : email}`, async () => {
      assert.equal((await signUp(email)).status, 200);
      assert.deepEqual(sent, [email.trim().toLowerCase()]);
    });
  }

  for (const [why, email] of [
    ["one character too many", `${"a".repeat(64)}@${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(58)}.com`],
    ["too long before the @", `${"a".repeat(65)}@example.com`],
    ["no domain", "jane@"],
    ["no dot in the domain", "jane@example"],
    ["a domain that starts with a dash", "jane@-example.com"],
    ["two at signs", "jane@x@example.com"],
    ["a control character", "jane\u0000@example.com"],
    ["an invisible character", "jane\u200b@example.com"],
    ["a name and brackets", "Jane<jane@example.com>"],
    ["two addresses", "jane@example.com,joe@example.com"],
    ["a list", ["jane@example.com"]],
    ["nothing", undefined],
  ]) {
    it(`refuses ${why} and sends nothing on`, async () => {
      const response = await signUp(email);
      assert.equal(response.status, 400);
      assert.deepEqual(await response.json(), { error: "invalid_email" });
      assert.deepEqual(sent, []);
    });
  }
});

describe("the body", () => {
  for (const body of ["null", "1", '"jane@example.com"', "[]"]) {
    it(`answers 400 to ${body}`, async () => {
      assert.equal((await post(body)).status, 400);
    });
  }

  it("refuses a large one before reading it all", async () => {
    const response = await post(JSON.stringify({ email: "jane@example.com", more: "x".repeat(5000) }));
    assert.equal(response.status, 413);
    assert.deepEqual(sent, []);
  });
});

describe("the limit", () => {
  it("counts by the visitor's address", async () => {
    assert.equal((await signUp("jane@example.com")).status, 200);
    assert.deepEqual(counted, ["203.0.113.7"]);
  });

  it("answers 429 over it, readable by the page, and sends nothing on", async () => {
    allowed = false;
    const response = await signUp("jane@example.com");
    assert.equal(response.status, 429);
    assert.deepEqual(await response.json(), { error: "rate_limited" });
    assert.equal(response.headers.get("Access-Control-Allow-Origin"), "https://everglow.social");
    assert.deepEqual(sent, []);
  });

  it("is required, like the other settings", async () => {
    const response = await post(JSON.stringify({ email: "jane@example.com" }), { ...env, RATE_LIMITER: undefined });
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { error: "misconfigured" });
    assert.deepEqual(sent, []);
  });
});

describe("Resend's answer", () => {
  const logged = () => mock.method(console, "error", () => undefined);

  it("treats a repeat signup as done", async () => {
    answer = () => Response.json({ message: "Contact already exists" }, { status: 422 });
    assert.equal((await signUp("jane@example.com")).status, 200);
  });

  it("does not call a missing segment a success", async () => {
    logged();
    answer = () => Response.json({ name: "not_found", message: "Segment does not exist" }, { status: 404 });
    assert.equal((await signUp("jane@example.com")).status, 502);
  });

  it("logs what went wrong without the address", async () => {
    const log = logged();
    answer = () => Response.json({ name: "validation_error", message: "jane@example.com is bad" }, { status: 422 });
    await signUp("jane@example.com");
    assert.deepEqual(log.mock.calls[0]?.arguments, ["resend_error", 422, "validation_error"]);
  });
});
