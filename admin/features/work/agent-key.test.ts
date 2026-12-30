import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { findAgent } from "@/features/work/agent-connections";
import { isAgentKey, makeAgentKey } from "@/features/work/agent-key";
import { withWorkDatabase } from "@/features/work/database";

const env = vi.hoisted(() => ({ AUTH0_SECRET: "" }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/env", () => ({ getEnv: () => env }));
vi.mock("@/features/work/database", () => ({ withWorkDatabase: vi.fn() }));

const START = "everglow_agent_".length;
/** The same key with another character at this place. */
const alter = (key: string, at: number) => `${key.slice(0, at)}${key[at] === "0" ? "1" : "0"}${key.slice(at + 1)}`;

beforeEach(() => {
  env.AUTH0_SECRET = "0".repeat(64);
});

describe("an agent's key", () => {
  it("is known as one of ours", () => {
    const keys = Array.from({ length: 20 }, makeAgentKey);
    expect(keys.every(isAgentKey)).toBe(true);
    expect(new Set(keys).size).toBe(20);
  });

  it("has the shape the secret scan looks for", () => {
    const pattern = /regex = '''(.*)'''/.exec(readFileSync("../.gitleaks.toml", "utf8"))?.[1];
    expect(makeAgentKey()).toMatch(new RegExp(`^${pattern}$`));
  });

  it.each([
    ["made up in the right shape", () => `everglow_agent_${"a1".repeat(32)}`],
    ["with another start", () => alter(makeAgentKey(), START)],
    ["with another character before its proof", () => alter(makeAgentKey(), START + 39)],
    ["with another character at the start of its proof", () => alter(makeAgentKey(), START + 40)],
    ["with another end", () => alter(makeAgentKey(), START + 63)],
    ["with the proof of another key", () => makeAgentKey().slice(0, START + 40) + makeAgentKey().slice(START + 40)],
    ["with more after it", () => `${makeAgentKey()}0`],
    ["that is empty", () => ""],
  ])("is refused %s, without asking the database", async (_name, key) => {
    expect(isAgentKey(key())).toBe(false);
    await expect(findAgent(key())).rejects.toMatchObject({ code: "KEY_UNKNOWN" });
    expect(withWorkDatabase).not.toHaveBeenCalled();
  });

  it("ends when the dashboard's secret changes", () => {
    const key = makeAgentKey();
    env.AUTH0_SECRET = "1".repeat(64);
    expect(isAgentKey(key)).toBe(false);
  });
});
