import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { answerAgent } from "@/features/mcp/answer-agent";
import type { Actor } from "@/features/work/access";
import { connect } from "@/features/work/testing/samples";

export const ADDRESS = "https://admin.example.com/mcp";

type Mode = "modern" | "legacy";

/** The official client, talking to the route without a network in between. */
export const connectClient = async (key: string, { mode = "modern" as Mode } = {}) => {
  const transport = new StreamableHTTPClientTransport(new URL(ADDRESS), {
    requestInit: { headers: { Authorization: `Bearer ${key}` } },
    fetch: (url, init) => {
      const request = new Request(url, init);
      request.headers.set("host", "admin.example.com");
      return request.method === "POST" ? answerAgent(request) : Promise.resolve(new Response(null, { status: 405 }));
    },
  });
  const client = new Client(
    { name: "test", version: "1.0.0" },
    { versionNegotiation: { mode: mode === "modern" ? { pin: "2026-07-28" } : "legacy" } },
  );
  await client.connect(transport);
  return client;
};

type Answer = { isError: boolean; text: string; data: Record<string, unknown> };

export const callTool = async (client: Client, name: string, input: Record<string, unknown> = {}): Promise<Answer> => {
  const { content, isError = false } = await client.callTool({ name, arguments: input });
  const [first] = content;
  if (first?.type !== "text") throw new Error("Every tool answers with text.");
  return { isError, text: first.text, data: first.text.startsWith("{") ? JSON.parse(first.text) : {} };
};

/** An agent with a client of its own, for this person. */
export const connectAgentFor = async (person: Actor, { canWrite = true } = {}) => {
  const { id, key } = await connect(person, { canWrite });
  const client = await connectClient(key);
  return { id, key, call: (name: string, input?: Record<string, unknown>) => callTool(client, name, input), client };
};
