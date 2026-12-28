import { InternalServerErrorException, ServiceUnavailableException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Test, TestingModule } from "@nestjs/testing";
import { ManagementClient, ManagementError } from "auth0";
import { mockDeep, mockReset } from "jest-mock-extended";
import { PinoLogger } from "nestjs-pino";
import { hashProviderSub } from "src/users/deleted-provider-sub";
import { AUTH0_MANAGEMENT_ERRORS, MANAGEMENT_ACCESS_CACHE_MAX_SECONDS } from "./auth0-management.constants";
import { Auth0ManagementService, grantedScopesOf } from "./auth0-management.service";

const mockDeleteUser = jest.fn();
const mockGetUser = jest.fn();
const mockChangePassword = jest.fn();
const mockClientCredentialsGrant = jest.fn();

jest.mock("auth0", () => {
  class MockManagementError extends Error {
    statusCode?: number;
    constructor(opts: { message?: string; statusCode?: number }) {
      super(opts.message);
      this.name = "ManagementError";
      this.statusCode = opts.statusCode;
    }
  }
  return {
    ManagementClient: jest.fn().mockImplementation(() => ({
      users: { delete: mockDeleteUser, get: mockGetUser },
      tickets: { changePassword: mockChangePassword },
    })),
    ManagementError: MockManagementError,
    AuthenticationClient: jest.fn().mockImplementation(() => ({
      oauth: { clientCredentialsGrant: mockClientCredentialsGrant },
    })),
  };
});

describe("Auth0ManagementService", () => {
  let service: Auth0ManagementService;
  const logger = mockDeep<PinoLogger>();

  const buildService = async (credentials: Record<string, string | undefined>): Promise<Auth0ManagementService> => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        Auth0ManagementService,
        {
          provide: ConfigService,
          useValue: {
            getOrThrow: jest.fn((key: string) => {
              if (key === "auth0.domain") return "test.example.auth0.com";
              throw new Error(`Unexpected getOrThrow key: ${key}`);
            }),
            get: jest.fn((key: string) => credentials[key]),
          },
        },
        {
          provide: PinoLogger,
          useValue: { setContext: jest.fn(), error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() },
        },
      ],
    }).compile();

    return module.get(Auth0ManagementService);
  };

  beforeEach(async () => {
    mockDeleteUser.mockReset();
    mockGetUser.mockReset();
    mockChangePassword.mockReset();
    mockClientCredentialsGrant.mockReset();
    mockReset(logger);
    jest.mocked(ManagementClient).mockClear();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        Auth0ManagementService,
        {
          provide: ConfigService,
          useValue: {
            getOrThrow: jest.fn((key: string) => {
              if (key === "auth0.domain") return "test.example.auth0.com";
              throw new Error(`Unexpected getOrThrow key: ${key}`);
            }),
            get: jest.fn((key: string) => {
              if (key === "auth0.managementClientId") return "mgmt-client-id";
              if (key === "auth0.managementClientSecret") return "mgmt-client-secret";
              if (key === "auth0.nativeClientId") return "native-client-id";
              return undefined;
            }),
          },
        },
        {
          provide: PinoLogger,
          useValue: logger,
        },
      ],
    }).compile();

    service = module.get(Auth0ManagementService);
  });

  describe("logs a failure without the Auth0 subject", () => {
    const providerSub = "auth0|abc123";
    const failure = () => new ManagementError({ message: "boom", statusCode: 500 });

    /** The one error line, with the subject's tombstone hash and not the subject. */
    const expectLoggedWithoutSubject = () => {
      expect(logger.error).toHaveBeenCalledTimes(1);
      expect(logger.error.mock.calls[0][0]).toMatchObject({ providerSubHash: hashProviderSub(providerSub) });
      expect(JSON.stringify(logger.error.mock.calls[0])).not.toContain(providerSub);
    };

    it("when reading the user", async () => {
      mockGetUser.mockRejectedValue(failure());

      const thrown: unknown = await service
        .getIdentityProviderTokens(providerSub, "apple")
        .catch((error: unknown) => error);

      expect((thrown as Error).message).not.toContain(providerSub);
      expectLoggedWithoutSubject();
    });

    it("when deleting the user", async () => {
      mockDeleteUser.mockRejectedValue(failure());

      const thrown: unknown = await service.deleteUser(providerSub).catch((error: unknown) => error);

      expect((thrown as Error).message).not.toContain(providerSub);
      expectLoggedWithoutSubject();
    });

    it("when minting a password-change ticket", async () => {
      mockChangePassword.mockRejectedValue(failure());

      await service.createPasswordChangeTicket(providerSub).catch(() => undefined);

      expectLoggedWithoutSubject();
    });
  });

  it("deletes the Auth0 user by providerSub", async () => {
    mockDeleteUser.mockResolvedValue(undefined);

    await expect(service.deleteUser("auth0|abc123")).resolves.toBeUndefined();
    expect(mockDeleteUser).toHaveBeenCalledWith("auth0|abc123");
  });

  it("treats Auth0 404 as success for idempotent retries", async () => {
    mockDeleteUser.mockRejectedValue(new ManagementError({ message: "not found", statusCode: 404 }));

    await expect(service.deleteUser("auth0|abc123")).resolves.toBeUndefined();
  });

  it("maps unexpected Auth0 errors to InternalServerErrorException", async () => {
    mockDeleteUser.mockRejectedValue(new ManagementError({ message: "boom", statusCode: 500 }));

    await expect(service.deleteUser("auth0|abc123")).rejects.toBeInstanceOf(InternalServerErrorException);
  });

  describe("checkAccess", () => {
    const grant = (scope: string, expiresIn = 86400) => ({
      data: { access_token: "opaque", token_type: "Bearer", expires_in: expiresIn, scope },
    });
    let clock: jest.SpiedFunction<typeof Date.now> | undefined;

    afterEach(() => {
      clock?.mockRestore();
      clock = undefined;
    });

    it("passes when the management token carries every scope asked for", async () => {
      mockClientCredentialsGrant.mockResolvedValue(grant("read:users delete:users read:user_idp_tokens"));

      await expect(service.checkAccess(["delete:users", "read:user_idp_tokens"])).resolves.toEqual({ ok: true });
      expect(mockClientCredentialsGrant).toHaveBeenCalledWith(
        { audience: "https://test.example.auth0.com/api/v2/" },
        expect.anything(),
      );
    });

    it("names the scopes the tenant has not granted", async () => {
      mockClientCredentialsGrant.mockResolvedValue(grant("delete:users"));

      await expect(service.checkAccess(["delete:users", "read:users", "read:user_idp_tokens"])).resolves.toEqual({
        ok: false,
        reason: "scope_missing",
        missingScopes: ["read:users", "read:user_idp_tokens"],
      });
    });

    it("reuses a successful probe instead of asking Auth0 again", async () => {
      mockClientCredentialsGrant.mockResolvedValue(grant("delete:users read:users read:user_idp_tokens"));

      await service.checkAccess(["delete:users"]);
      await service.checkAccess(["delete:users", "read:users"]);

      expect(mockClientCredentialsGrant).toHaveBeenCalledTimes(1);
    });

    it("asks again when the cached grant lacks a scope, so a fixed tenant takes effect", async () => {
      mockClientCredentialsGrant
        .mockResolvedValueOnce(grant("delete:users"))
        .mockResolvedValueOnce(grant("delete:users read:users"));

      await expect(service.checkAccess(["read:users"])).resolves.toMatchObject({ ok: false });
      await expect(service.checkAccess(["read:users"])).resolves.toEqual({ ok: true });
    });

    it("caches a grant no longer than MANAGEMENT_ACCESS_CACHE_MAX_SECONDS, however long Auth0's token lives", async () => {
      const start = Date.now();
      clock = jest.spyOn(Date, "now").mockReturnValue(start);
      mockClientCredentialsGrant.mockResolvedValue(grant("delete:users", 86400));

      await service.checkAccess(["delete:users"]);
      clock.mockReturnValue(start + MANAGEMENT_ACCESS_CACHE_MAX_SECONDS * 1000 - 1);
      await service.checkAccess(["delete:users"]);
      expect(mockClientCredentialsGrant).toHaveBeenCalledTimes(1);

      clock.mockReturnValue(start + MANAGEMENT_ACCESS_CACHE_MAX_SECONDS * 1000);
      await expect(service.checkAccess(["delete:users"])).resolves.toEqual({ ok: true });
      expect(mockClientCredentialsGrant).toHaveBeenCalledTimes(2);
    });

    it("does not cache a grant that reports no lifetime, and probes again on the next check", async () => {
      mockClientCredentialsGrant.mockResolvedValue({
        data: { access_token: "opaque", token_type: "Bearer", scope: "delete:users" },
      });

      await expect(service.checkAccess(["delete:users"])).resolves.toEqual({ ok: true });
      await expect(service.checkAccess(["delete:users"])).resolves.toEqual({ ok: true });
      expect(mockClientCredentialsGrant).toHaveBeenCalledTimes(2);
    });

    it("reports a token Auth0 refuses (a bad secret) without throwing", async () => {
      mockClientCredentialsGrant.mockRejectedValue(Object.assign(new Error("access_denied"), { statusCode: 401 }));

      await expect(service.checkAccess(["delete:users"])).resolves.toEqual({ ok: false, reason: "token_refused" });
    });

    it("reports Auth0 being unreachable without throwing", async () => {
      mockClientCredentialsGrant.mockRejectedValue(new Error("fetch failed"));

      await expect(service.checkAccess(["delete:users"])).resolves.toEqual({ ok: false, reason: "probe_failed" });
    });

    it("reports missing credentials without calling Auth0", async () => {
      const unconfigured = await buildService({});

      await expect(unconfigured.checkAccess(["delete:users"])).resolves.toEqual({
        ok: false,
        reason: "credentials_missing",
      });
      expect(mockClientCredentialsGrant).not.toHaveBeenCalled();
    });
  });

  describe("grantedScopesOf", () => {
    it("reads the grant's scope string", () => {
      expect(grantedScopesOf({ scope: "a b  c" })).toEqual(new Set(["a", "b", "c"]));
    });

    it("falls back to the scope claim of a JWT access token", () => {
      const payload = Buffer.from(JSON.stringify({ scope: "delete:users read:users" })).toString("base64url");
      expect(grantedScopesOf({ access_token: `h.${payload}.s` })).toEqual(new Set(["delete:users", "read:users"]));
    });

    it("grants nothing for an opaque token with no scope", () => {
      expect(grantedScopesOf({ access_token: "opaque" })).toEqual(new Set());
    });
  });

  describe("getIdentityProviderTokens", () => {
    it("returns the tokens of the identity from the requested provider", async () => {
      mockGetUser.mockResolvedValue({
        identities: [
          { provider: "auth0", connection: "Username-Password-Authentication", user_id: "abc" },
          { provider: "apple", connection: "apple", user_id: "001.abc", access_token: "a-1", refresh_token: "r-1" },
        ],
      });

      await expect(service.getIdentityProviderTokens("apple|001.abc", "apple")).resolves.toEqual([
        { accessToken: "a-1", refreshToken: "r-1" },
      ]);
      expect(mockGetUser).toHaveBeenCalledWith("apple|001.abc", { fields: "identities", include_fields: true });
    });

    it("returns empty tokens when the identity has none exposed (missing read:user_idp_tokens)", async () => {
      mockGetUser.mockResolvedValue({ identities: [{ provider: "apple", connection: "apple", user_id: "001.abc" }] });

      await expect(service.getIdentityProviderTokens("apple|001.abc", "apple")).resolves.toEqual([
        { accessToken: undefined, refreshToken: undefined },
      ]);
    });

    it("returns every identity of the provider when accounts are linked", async () => {
      mockGetUser.mockResolvedValue({
        identities: [
          { provider: "apple", connection: "apple", user_id: "001.abc", refresh_token: "r-1" },
          { provider: "apple", connection: "apple", user_id: "002.def", refresh_token: "r-2" },
        ],
      });

      await expect(service.getIdentityProviderTokens("apple|001.abc", "apple")).resolves.toEqual([
        { accessToken: undefined, refreshToken: "r-1" },
        { accessToken: undefined, refreshToken: "r-2" },
      ]);
    });

    it("returns no entries when no identity matches the provider", async () => {
      mockGetUser.mockResolvedValue({ identities: [{ provider: "auth0", connection: "db", user_id: "abc" }] });

      await expect(service.getIdentityProviderTokens("auth0|abc", "apple")).resolves.toEqual([]);
    });

    it("returns null when the Auth0 user no longer exists", async () => {
      mockGetUser.mockRejectedValue(new ManagementError({ message: "not found", statusCode: 404 }));

      await expect(service.getIdentityProviderTokens("apple|001.abc", "apple")).resolves.toBeNull();
    });

    it("maps unexpected Auth0 errors to InternalServerErrorException", async () => {
      mockGetUser.mockRejectedValue(new ManagementError({ message: "boom", statusCode: 500 }));

      await expect(service.getIdentityProviderTokens("apple|001.abc", "apple")).rejects.toBeInstanceOf(
        InternalServerErrorException,
      );
    });
  });

  describe("credentials", () => {
    // Account deletion and password-change tickets share the management client;
    // a missing secret must fail those endpoints rather than stop the API from starting.
    it("constructs without management credentials and does not build a client", async () => {
      jest.mocked(ManagementClient).mockClear();

      await expect(buildService({})).resolves.toBeInstanceOf(Auth0ManagementService);

      expect(ManagementClient).not.toHaveBeenCalled();
    });

    it("fails the delete with a server error when credentials are missing", async () => {
      const unconfigured = await buildService({ "auth0.managementClientId": "id-only" });

      await expect(unconfigured.deleteUser("auth0|abc123")).rejects.toBeInstanceOf(InternalServerErrorException);
      await expect(unconfigured.deleteUser("auth0|abc123")).rejects.toThrow(
        AUTH0_MANAGEMENT_ERRORS.CREDENTIALS_NOT_CONFIGURED(),
      );
    });

    it("builds the client once and reuses it across calls", async () => {
      jest.mocked(ManagementClient).mockClear();

      await service.deleteUser("auth0|abc123");
      await service.deleteUser("auth0|def456");

      expect(ManagementClient).toHaveBeenCalledTimes(1);
    });
  });

  describe("createPasswordChangeTicket", () => {
    it("requests a five-minute ticket with the native client id", async () => {
      mockChangePassword.mockResolvedValue({ ticket: "https://auth0.example/ticket" });

      await expect(service.createPasswordChangeTicket("auth0|abc123")).resolves.toEqual({
        ticketUrl: "https://auth0.example/ticket",
      });
      expect(mockChangePassword).toHaveBeenCalledWith(
        {
          user_id: "auth0|abc123",
          client_id: "native-client-id",
          mark_email_as_verified: false,
          ttl_sec: 300,
        },
        { abortSignal: expect.any(AbortSignal) as AbortSignal },
      );
      // Every call of this client, the ones of account deletion included.
      expect(ManagementClient).toHaveBeenCalledWith(expect.objectContaining({ timeoutInSeconds: 5 }));
    });

    it("answers 503 and stops waiting after 5 seconds when Auth0 never answers", async () => {
      const limit = new AbortController();
      const timeout = jest.spyOn(AbortSignal, "timeout").mockReturnValue(limit.signal);
      try {
        mockChangePassword.mockReturnValue(new Promise(() => undefined));

        const ticket = service.createPasswordChangeTicket("auth0|abc123");
        limit.abort(new DOMException("The operation was aborted due to timeout", "TimeoutError"));

        await expect(ticket).rejects.toBeInstanceOf(ServiceUnavailableException);
        expect(timeout).toHaveBeenCalledWith(5000);
        const [, options] = mockChangePassword.mock.calls[0] as [unknown, { abortSignal: AbortSignal }];
        expect(options.abortSignal.aborted).toBe(true);
      } finally {
        timeout.mockRestore();
      }
    });

    it.each([
      ["a connection that fails", new ManagementError({ message: "fetch failed" })],
      ["a server error", new ManagementError({ message: "boom", statusCode: 502 })],
      ["its rate limit", new ManagementError({ message: "slow down", statusCode: 429 })],
    ])("answers 503 on %s", async (_name, failure) => {
      mockChangePassword.mockRejectedValue(failure);

      await expect(service.createPasswordChangeTicket("auth0|abc123")).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
    });

    it("fails when the native client id is missing", async () => {
      const unconfigured = await buildService({
        "auth0.managementClientId": "mgmt-client-id",
        "auth0.managementClientSecret": "mgmt-client-secret",
      });

      await expect(unconfigured.createPasswordChangeTicket("auth0|abc123")).rejects.toBeInstanceOf(
        InternalServerErrorException,
      );
      await expect(unconfigured.createPasswordChangeTicket("auth0|abc123")).rejects.toThrow(
        AUTH0_MANAGEMENT_ERRORS.PASSWORD_CHANGE_TICKET_NOT_CONFIGURED(),
      );
      expect(mockChangePassword).not.toHaveBeenCalled();
    });

    it("fails when Auth0 returns no ticket URL", async () => {
      mockChangePassword.mockResolvedValue({});

      await expect(service.createPasswordChangeTicket("auth0|abc123")).rejects.toBeInstanceOf(
        InternalServerErrorException,
      );
    });

    it("answers a client-safe 500 when Auth0 refuses the request, since waiting won't help", async () => {
      mockChangePassword.mockRejectedValue(new ManagementError({ message: "Insufficient scope", statusCode: 403 }));

      await expect(service.createPasswordChangeTicket("auth0|abc123")).rejects.toBeInstanceOf(
        InternalServerErrorException,
      );
      await expect(service.createPasswordChangeTicket("auth0|abc123")).rejects.toThrow(
        AUTH0_MANAGEMENT_ERRORS.PASSWORD_CHANGE_TICKET_FAILED(),
      );
    });
  });
});
