import { buildInvitationUrl, extractInvitationToken } from "./events.invitation";

describe("events.invitation", () => {
  describe("buildInvitationUrl", () => {
    it("composes a shareable URL from the stored invite token", () => {
      expect(buildInvitationUrl("token-123")).toBe("https://everglow.social/join?code=token-123");
    });
  });

  describe("extractInvitationToken", () => {
    it("returns a bare token unchanged", () => {
      expect(extractInvitationToken("token-123")).toBe("token-123");
    });

    it.each([
      "https://everglow.social/join?code=token-123",
      "everglow.social/join?code=token-123",
      "https://everglow.social/join/?utm_source=x&code=token-123&ref=y#top",
      buildInvitationUrl("token-123"),
    ])("extracts the token from %s", (link) => {
      expect(extractInvitationToken(link)).toBe("token-123");
    });

    it("still reads a link shared with the token in the path", () => {
      expect(extractInvitationToken("https://everglow.social/join/token-123")).toBe("token-123");
    });

    it("still reads a link shared on the old domain", () => {
      expect(extractInvitationToken("https://events.everglow.app/invite/token-123")).toBe("token-123");
    });

    it("trims whitespace from pasted input", () => {
      expect(extractInvitationToken("  token-123  ")).toBe("token-123");
    });

    it("takes the last path segment of a link with a trailing slash or a query string", () => {
      expect(extractInvitationToken("https://events.everglow.app/invite/token-123/")).toBe("token-123");
      expect(extractInvitationToken("https://events.everglow.app/invite/token-123?ref=share")).toBe("token-123");
      expect(extractInvitationToken("https://events.everglow.app/invite/token-123#join")).toBe("token-123");
    });

    it("falls back to splitting on slashes for a link without a scheme", () => {
      expect(extractInvitationToken("events.everglow.app/invite/token-123")).toBe("token-123");
      expect(extractInvitationToken("events.everglow.app/invite/token-123/")).toBe("token-123");
    });
  });
});
