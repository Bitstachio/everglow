import "server-only";
import { hashAgentKey } from "@/features/work/agent-key";
import { getEnv } from "@/lib/env";

/** The longest description is 50,000 characters, and written as JSON none of them takes more than this. */
export const MAX_BODY_BYTES = 512 * 1024;

/** For one key on one server. With several servers it is that many times more: it stops a loop, it isn't a quota. */
export const REQUESTS_PER_MINUTE = 120;

/** For one connection on one server, in the same way: uses of a tool, also those that are refused. */
export const CALLS_PER_MINUTE = 60;

/** A refusal before any tool. JSON-RPC, without an id because nothing was read yet. */
export const refuseRequest = (status: number, message: string, headers: HeadersInit = {}) =>
  Response.json({ jsonrpc: "2.0", id: null, error: { code: -32000, message } }, { status, headers });

/** An answer that means the key is no good. It says so in plain words, because this is all a person gets to see. */
export const refuseKey = (message: string) =>
  refuseRequest(401, message, { "WWW-Authenticate": 'Bearer error="invalid_token"' });

/**
 * Agents aren't browsers and name no Origin, so a page of another site has no business here. The Host has to be ours,
 * or a site could point its own name at a server on someone's machine.
 */
export const isForUs = ({ headers }: Request) => {
  const { host, origin } = new URL(getEnv().APP_BASE_URL);
  return headers.get("host") === host && (headers.get("origin") ?? origin) === origin;
};

export const readKey = ({ headers }: Request) => /^Bearer +(\S+)$/i.exec(headers.get("authorization") ?? "")?.[1];

/**
 * What was sent, or the refusal. One message only: older versions of the protocol allow a hundred in one body, which no
 * tool we know of sends, and which would get around every count.
 */
export const readMessage = async ({ body }: Request): Promise<{ message: unknown } | Response> => {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of body ?? []) {
    size += chunk.byteLength;
    if (size > MAX_BODY_BYTES) return refuseRequest(413, "This is too large. Send less at once.");
    chunks.push(chunk);
  }

  let message: unknown;
  try {
    message = JSON.parse(Buffer.concat(chunks).toString());
  } catch {
    return refuseRequest(400, "This isn't JSON.");
  }
  return Array.isArray(message) ? refuseRequest(400, "Send one message at a time, not a list.") : { message };
};

const MINUTE = 60_000;

/** Counts in the memory of this server, so it costs the database nothing. Forgets everything each minute. */
const counter = (most: number) => {
  let startedAt = 0;
  const seen = new Map<string, number>();
  return (id: string) => {
    const now = Date.now();
    if (now - startedAt >= MINUTE) {
      startedAt = now;
      seen.clear();
    }
    const count = (seen.get(id) ?? 0) + 1;
    seen.set(id, count);
    return count > most;
  };
};

const hasTooManyRequests = counter(REQUESTS_PER_MINUTE);
export const isTooFast = (key: string) => hasTooManyRequests(hashAgentKey(key));

/** Counts one use of a tool. By itself, so that it holds however the call came in. */
export const hasTooManyCalls = counter(CALLS_PER_MINUTE);
