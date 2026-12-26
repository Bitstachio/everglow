import { buildInvitationUrl, extractInvitationToken } from "./events.invitation";

const CODE = "0b9f6c1e-7f5a-4c1d-9d0e-3a4b5c6d7e8f";
const LINK = `https://everglow.social/join?code=${CODE}`;

// The same two lists as in mobile/features/events/lib/invite.test.ts: change them together.
const INVITES: [string, string][] = [
  ["the code alone", `  ${CODE}  `],
  ["a link as the API makes them", LINK],
  ["a link without a scheme and with more in its query", `everglow.social/join/?a=b&code=${CODE}&c=d#top`],
  ["an older link", `https://everglow.social/join/${CODE}`],
  [
    "an older link with a slash, a query or a fragment after it",
    `https://everglow.social/join/${CODE}/?utm_source=x#top`,
  ],
  ["a link on the old domain", `https://events.everglow.app/invite/${CODE}`],
  ["a link on the old domain without a scheme", `events.everglow.app/invite/${CODE}/`],
  ["a link on a test server", `http://localhost:3000/join?code=${CODE}`],
  ["the app's own scheme", `everglowmobile://join/${CODE}`],
  ["the message the app shares", `Sam & Jo’s wedding · join the event\n${LINK}`],
  ["a message with words after the link", `${LINK} see you Saturday`],
  ["a link that ends a sentence", `Join here: ${LINK}.`],
  ["a link in brackets", `Photos go here (${LINK})`],
];
const NOT_INVITES: [string, string][] = [
  ["words", "hello there"],
  ["one word", "hello"],
  ["a menu", "https://menu.example.com/table/4"],
  ["another app's invite", "https://chat.example.com/invite/abc123"],
  ["a Wi-Fi code", "WIFI:S:Barn;T:WPA;P:dance/floor;;"],
  ["a link that was cut off", "https://everglow.social/join?code=0b9f6c1e-7f5a"],
  ["a link without a code", "https://everglow.social/join"],
  ["a slash", "/"],
];

describe("events.invitation", () => {
  describe("buildInvitationUrl", () => {
    it("composes a shareable URL from the stored invite token", () => {
      expect(buildInvitationUrl("token-123")).toBe("https://everglow.social/join?code=token-123");
    });
  });

  describe("extractInvitationToken", () => {
    it.each(INVITES)("reads %s", (_, input) => {
      expect(extractInvitationToken(input)).toBe(CODE);
    });

    it("reads the links it makes", () => {
      expect(extractInvitationToken(buildInvitationUrl(CODE))).toBe(CODE);
    });

    it.each(NOT_INVITES)("leaves %s as it is, so no event is found", (_, input) => {
      expect(extractInvitationToken(input)).toBe(input);
    });
  });
});
