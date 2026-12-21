import { servesSwagger } from "./swagger.config";

describe("servesSwagger", () => {
  it.each([undefined, "development", "test"])("is off until it is asked for, with NODE_ENV=%s", (NODE_ENV) => {
    expect(servesSwagger({ NODE_ENV })).toBe(false);
  });

  it.each(["", "false", "1", "TRUE"])("takes only the word true, not %j", (SWAGGER_ENABLED) => {
    expect(servesSwagger({ NODE_ENV: "development", SWAGGER_ENABLED })).toBe(false);
  });

  it.each([undefined, "development", "test"])("is on when asked for, with NODE_ENV=%s", (NODE_ENV) => {
    expect(servesSwagger({ NODE_ENV, SWAGGER_ENABLED: "true" })).toBe(true);
  });

  it("stays off in production, which staging runs as too, even when asked for", () => {
    expect(servesSwagger({ NODE_ENV: "production", SWAGGER_ENABLED: "true" })).toBe(false);
  });
});
