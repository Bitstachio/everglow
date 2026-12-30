import { lostChrome } from "./lost-chrome";

const LOST = `04:22:46.264 [ERROR] maestro.drivers.CdpWebDriver.invokeSuspend: Failed to execute JS
java.lang.IllegalStateException: No message with id 6 received within 30000ms`;
const command = (message: string) =>
  `04:22:46.283 [ERROR] maestro.orchestra.Orchestra.executeCommands: [Command execution] CommandFailed: ${message}`;
const NO_SIZE = "null cannot be cast to non-null type kotlin.Int";
const NOT_SEEN = "Assertion is false: id: login-submit is visible";

describe("lostChrome", () => {
  it.each([
    ["a step", `${LOST}\n${command(NO_SIZE)}`],
    ["the start, before the first step", `${LOST}\njava.lang.NullPointerException: ${NO_SIZE}`],
    ["a step, and then the cleaning up failed too", `${LOST}\n${command(NO_SIZE)}\n${command(NOT_SEEN)}`],
  ])("is true when the lost connection failed %s", (_, log) => expect(lostChrome(log)).toBe(true));

  it.each([
    ["the app showed something else", command(NOT_SEEN)],
    ["Maestro got over the lost connection, and the app then showed something else", `${LOST}\n${command(NOT_SEEN)}`],
    ["Maestro had no window size for another reason", command(NO_SIZE)],
    ["nothing failed", LOST],
  ])("is false when %s", (_, log) => expect(lostChrome(log)).toBe(false));
});
