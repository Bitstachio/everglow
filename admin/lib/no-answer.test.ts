import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error";
import { describe, expect, it } from "vitest";
import { SESSION_OVER } from "@/lib/auth/session-over";
import { whyNoAnswer } from "@/lib/no-answer";

describe("whyNoAnswer", () => {
  it.each([
    ["the guard turned it away", new Error(SESSION_OVER), "signed-out"],
    ["a newer server doesn’t know the action", new UnrecognizedActionError("not found"), "new-version"],
    ["the connection dropped", new TypeError("Failed to fetch"), "unknown"],
    ["something else answered", new Error("An unexpected response was received from the server."), "unknown"],
    ["the action itself failed", new Error("Server error"), "unknown"],
    ["something that is no error was thrown", SESSION_OVER, "unknown"],
  ])("when %s", (_, error, why) => {
    expect(whyNoAnswer(error)).toBe(why);
  });
});
