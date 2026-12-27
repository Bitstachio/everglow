import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { answerAgent } from "@/features/mcp/answer-agent";
import { CALLS_PER_MINUTE } from "@/features/mcp/request-checks";
import { MOST_WAITING } from "@/features/mcp/turns";
import { findAgent } from "@/features/work/agent-connections";
import { makeAgentKey } from "@/features/work/agent-key";
import { listChoices } from "@/features/work/choices";
import { WorkError } from "@/features/work/work-error";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({
  getEnv: () => ({ APP_BASE_URL: "https://admin.example.com", AUTH0_SECRET: "0".repeat(64) }),
}));
vi.mock("@/features/work/database", () => ({ withWorkDatabase: vi.fn(), inWorkTransaction: vi.fn() }));
vi.mock("@/features/work/agent-connections", () => ({ findAgent: vi.fn() }));
vi.mock("@/features/work/choices", () => ({ listChoices: vi.fn() }));

const nothing = { statuses: [], priorities: [], types: [], areas: [], labels: [], projects: [], members: [] };

const listOptions = (version: "current" | "older") => ({
  jsonrpc: "2.0",
  id: 1,
  method: "tools/call",
  params: {
    name: "list_options",
    arguments: {},
    ...(version === "current" && {
      _meta: {
        "io.modelcontextprotocol/protocolVersion": "2026-07-28",
        "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" },
        "io.modelcontextprotocol/clientCapabilities": {},
      },
    }),
  },
});

const requestFor = (key: string, body: unknown, version: "current" | "older" = "older") =>
  new Request("https://admin.example.com/mcp", {
    method: "POST",
    headers: {
      host: "admin.example.com",
      authorization: `Bearer ${key}`,
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
      ...(version === "current" && {
        "mcp-protocol-version": "2026-07-28",
        "mcp-method": "tools/call",
        "mcp-name": "list_options",
      }),
    },
    body: JSON.stringify(body),
  });

const send = (...sent: Parameters<typeof requestFor>) => answerAgent(requestFor(...sent));

let connections = 0;

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "info").mockImplementation(() => {});
  const connectionId = `connection-${++connections}`;
  const actor = { kind: "AGENT", id: "claude", actingForId: "sam", canWrite: true, connectionId } as const;
  vi.mocked(findAgent).mockResolvedValue({ actor, personName: "Sam Reyes", stopped: null });
  vi.mocked(listChoices).mockResolvedValue(nothing);
});
afterEach(() => {
  vi.useRealTimers();
});

describe("many calls", () => {
  it.each([1, 2, 100])("are refused in one request: a list of %i", async (length) => {
    const response = await send(
      makeAgentKey(),
      Array.from({ length }, () => listOptions("older")),
    );
    expect(response.status).toBe(400);
    expect((await response.json()).error.message).toContain("one message at a time");
    expect(findAgent).not.toHaveBeenCalled();
    expect(listChoices).not.toHaveBeenCalled();
  });

  it("are refused after a minute's worth, with what to do, until the minute is over", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 120_000 });
    const key = makeAgentKey();
    for (let n = 0; n < CALLS_PER_MINUTE; n++) await send(key, listOptions("older"));
    expect(listChoices).toHaveBeenCalledTimes(CALLS_PER_MINUTE);

    const answer = await (await send(key, listOptions("older"))).text();
    expect(answer).toContain('"isError":true');
    expect(answer).toContain("Wait a minute");
    expect(listChoices).toHaveBeenCalledTimes(CALLS_PER_MINUTE);

    vi.setSystemTime(Date.now() + 60_000);
    await send(key, listOptions("older"));
    expect(listChoices).toHaveBeenCalledTimes(CALLS_PER_MINUTE + 1);
  });

  it.each(["current", "older"] as const)("at once are done two at a time, with the %s protocol", async (version) => {
    let running = 0;
    let most = 0;
    vi.mocked(listChoices).mockImplementation(async () => {
      most = Math.max(most, ++running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running--;
      return nothing;
    });
    const key = makeAgentKey();
    const answers = await Promise.all(Array.from({ length: 7 }, () => send(key, listOptions(version), version)));
    for (const answer of answers) expect(await answer.text()).toContain("untrustedText");
    expect(listChoices).toHaveBeenCalledTimes(7);
    expect(most).toBe(2);
  });

  it("are refused when too many wait already, and work again once those are done", async () => {
    let finish = () => {};
    const slow = new Promise<typeof nothing>((resolve) => (finish = () => resolve(nothing)));
    vi.mocked(listChoices).mockReturnValue(slow);
    const key = makeAgentKey();
    const first = Array.from({ length: 2 + MOST_WAITING }, () => send(key, listOptions("older")));
    await vi.waitFor(() => expect(listChoices).toHaveBeenCalledTimes(2));

    const refused = await send(key, listOptions("older"));
    expect(refused.status).toBe(429);
    expect(refused.headers.get("Retry-After")).toBe("5");
    expect((await refused.json()).error.message).toContain("Wait for the answers");

    finish();
    for (const { status } of await Promise.all(first)) expect(status).toBe(200);
    expect(listChoices).toHaveBeenCalledTimes(2 + MOST_WAITING);
    expect((await send(key, listOptions("older"))).status).toBe(200);
  });

  it("are read only when it is their turn, because a message can take up a lot of memory", async () => {
    let finish = () => {};
    const slow = new Promise<typeof nothing>((resolve) => (finish = () => resolve(nothing)));
    vi.mocked(listChoices).mockReturnValue(slow);
    const key = makeAgentKey();
    const requests = Array.from({ length: 4 + MOST_WAITING }, () => requestFor(key, listOptions("older")));
    const answers = requests.map(answerAgent);
    await vi.waitFor(() => expect(listChoices).toHaveBeenCalledTimes(2));
    await Promise.all(answers.slice(2 + MOST_WAITING));
    expect(requests.map(({ bodyUsed }) => bodyUsed)).toEqual(requests.map((_, index) => index < 2));

    finish();
    await Promise.all(answers);
    expect(requests.filter(({ bodyUsed }) => bodyUsed)).toHaveLength(2 + MOST_WAITING);
  });

  it("notice that the key was revoked while they waited", async () => {
    let finish = () => {};
    const slow = new Promise<typeof nothing>((resolve) => (finish = () => resolve(nothing)));
    vi.mocked(listChoices).mockReturnValue(slow);
    const key = makeAgentKey();
    const first = [send(key, listOptions("older")), send(key, listOptions("older"))];
    await vi.waitFor(() => expect(listChoices).toHaveBeenCalledTimes(2));
    const waiting = send(key, listOptions("older"));
    vi.mocked(findAgent).mockRejectedValue(new WorkError("KEY_REVOKED"));
    finish();
    await Promise.all(first);
    expect((await waiting).status).toBe(401);
    expect(listChoices).toHaveBeenCalledTimes(2);
  });
});
