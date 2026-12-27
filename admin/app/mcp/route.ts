import { answerAgent } from "@/features/mcp/answer-agent";

/** Seconds. A call takes well under one; this ends one that hangs. */
export const maxDuration = 30;

/** For AI agents, with a key of their own instead of a session. Next.js answers every other method with 405. */
export const POST = (request: Request) => answerAgent(request);
