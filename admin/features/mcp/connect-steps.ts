import type { AgentName } from "@/features/work/agent-rules";

/** Where the key lives on someone's machine. Settings only ever hold this name, so none of them has the key. */
export const KEY_VARIABLE = "EVERGLOW_WORK_KEY";

/** What each tool calls this server. */
const SERVER = "everglow-work";

/** For the end of ~/.zshrc. A key has only letters, figures and "_", so there is nothing to escape. */
export const exportLine = (key: string) => `export ${KEY_VARIABLE}=${key}`;

/** The single quotes keep the shell from filling in the key. Claude Code does that itself, each time it starts. */
const claudeCommand = (address: string) =>
  `claude mcp add --scope user --transport http ${SERVER} ${address} --header 'Authorization: Bearer \${${KEY_VARIABLE}}'`;

const cursorSettings = (address: string) =>
  JSON.stringify(
    { mcpServers: { [SERVER]: { url: address, headers: { Authorization: `Bearer \${env:${KEY_VARIABLE}}` } } } },
    null,
    2,
  );

type Step = { text: string; label: string; copy: string };

/** How each tool learns where the tracker is. Never with the key in it. */
export const addStep = (agent: AgentName, address: string): Step => {
  if (agent === "CLAUDE") {
    return { text: "Run this in a new terminal.", label: "Copy Command", copy: claudeCommand(address) };
  }
  if (agent === "CURSOR") {
    return {
      text: "Add this to ~/.cursor/mcp.json, then quit Cursor and open it again.",
      label: "Copy Settings",
      copy: cursorSettings(address),
    };
  }
  return {
    text: `Add an MCP server with this address, over Streamable HTTP. It needs the header “Authorization: Bearer” with the key after it. Read the key from ${KEY_VARIABLE} if the tool can.`,
    label: "Copy Address",
    copy: address,
  };
};
