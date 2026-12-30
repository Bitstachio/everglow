import { lostChrome } from "./lost-chrome";

const step = (time: string) =>
  `${time} [ INFO] maestro.cli.runner.MaestroCommandRunner.runCommands$lambda$0: Assert that id: events-profile-button is visible RUNNING`;
const noScript = (
  time: string,
  error = "java.lang.IllegalStateException: No message with id 6 received within 30000ms",
) =>
  `${time} [ERROR] maestro.drivers.CdpWebDriver.invokeSuspend: Failed to execute JS\n${error}\n\tat CdpClient.waitForMessage(CdpClient.kt:225)`;
const failed = (time: string, message: string) =>
  `${time} [ERROR] maestro.orchestra.Orchestra.executeCommands: [Command execution] CommandFailed: ${message}`;
const NO_SIZE = "null cannot be cast to non-null type kotlin.Int";
const NOT_SEEN = "Assertion is false: id: events-profile-button is visible";

const log = (...lines: string[]) => lines.join("\n");
// The times and words of a real run.
const LOST = log(step("04:22:45.938"), noScript("04:22:46.264"));
const FAILED = failed("04:22:46.283", NO_SIZE);

describe("lostChrome", () => {
  it.each([
    ["a step", log(LOST, FAILED)],
    ["the start, before the first step", log(LOST, `java.lang.NullPointerException: ${NO_SIZE}`)],
    ["a step, and then the cleaning up failed too", log(LOST, FAILED, failed("04:22:50.000", NOT_SEEN))],
    ["a step at midnight", log(step("23:59:59.900"), noScript("00:00:00.200"), failed("00:00:00.300", NO_SIZE))],
    [
      "opening the app",
      log(step("04:22:45.938"), failed("04:22:46.264", "No message with id 3 received within 30000ms")),
    ],
  ])("is true when the lost connection failed %s", (_, text) => expect(lostChrome(text)).toBe(true));

  it.each([
    [
      "the page hung for 30 seconds",
      log(step("04:22:45.938"), noScript("04:23:16.264"), failed("04:23:16.283", NO_SIZE)),
    ],
    ["the page hung before the connection was lost", log(step("04:21:00.000"), noScript("04:21:30.100"), LOST, FAILED)],
    [
      "the script failed for another reason",
      log(step("04:22:45.938"), noScript("04:22:46.264", "JS error: x"), FAILED),
    ],
    ["the log has no times", log(step("?"), noScript("?"), FAILED)],
    ["nothing is known about the time before", log(noScript("04:22:46.264"), FAILED)],
    [
      "Maestro got over the lost connection, and the app then showed something else",
      log(LOST, failed("04:22:59.000", NOT_SEEN)),
    ],
    ["the app showed something else", log(step("04:22:45.938"), failed("04:22:59.000", NOT_SEEN))],
    ["nothing failed", LOST],
  ])("is false when %s", (_, text) => expect(lostChrome(text)).toBe(false));
});
