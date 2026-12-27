import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { addStep, exportLine, KEY_VARIABLE } from "@/features/mcp/connect-steps";

const ADDRESS = "https://admin.example.com/mcp";
const KEY = `everglow_agent_${"a1".repeat(32)}`;

describe("the steps to connect", () => {
  it("leave the key to Claude Code: the shell passes on only the variable's name", () => {
    const command = addStep("CLAUDE", ADDRESS).copy.replace(/^claude /, "printf '%s\\n' ");
    const words = execFileSync("sh", ["-c", command], { env: { ...process.env, [KEY_VARIABLE]: KEY } }).toString();
    expect(words.trim().split("\n")).toEqual([
      ...["mcp", "add", "--scope", "user", "--transport", "http", "everglow-work", ADDRESS, "--header"],
      `Authorization: Bearer \${${KEY_VARIABLE}}`,
    ]);
  });

  it("give Cursor settings that name the variable", () => {
    expect(JSON.parse(addStep("CURSOR", ADDRESS).copy)).toEqual({
      mcpServers: {
        "everglow-work": { url: ADDRESS, headers: { Authorization: `Bearer \${env:${KEY_VARIABLE}}` } },
      },
    });
  });

  it("put the whole key in the variable", () => {
    const read = `${exportLine(KEY)}; printf %s "$${KEY_VARIABLE}"`;
    expect(execFileSync("sh", ["-c", read]).toString()).toBe(KEY);
  });
});
