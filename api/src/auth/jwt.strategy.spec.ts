// Only the provider token: signing-key-set.spec.ts tests the key set itself.
jest.mock("./signing-key-set", () => ({ SigningKeySet: class SigningKeySet {} }));

jest.mock("passport-jwt", () => {
  class MockJwtStrategy {
    name = "jwt";
  }

  return {
    ExtractJwt: {
      fromAuthHeaderAsBearerToken: jest.fn(),
    },
    Strategy: MockJwtStrategy,
  };
});

import { UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Test, TestingModule } from "@nestjs/testing";
import { PrismaClient } from "generated/prisma/client";
import { DeepMockProxy, mockDeep } from "jest-mock-extended";
import { PinoLogger } from "nestjs-pino";
import { RESPONSE_TEMPLATES } from "src/common/constants/templates.constants";
import { ApiException } from "src/common/errors/api.exception";
import { PrismaService } from "src/prisma/prisma.service";
import { UsersService } from "src/users/users.service";
import { UserWithDetails } from "src/users/users.types";
import { RequestToAuthenticate } from "./auth.types";
import { JwtPayloadDto } from "./jwt-payload.dto";
import { JwtStrategy } from "./jwt.strategy";
import { SigningKeySet } from "./signing-key-set";

describe("JwtStrategy", () => {
  let strategy: JwtStrategy;
  let usersService: DeepMockProxy<UsersService>;
  let prisma: DeepMockProxy<PrismaClient>;
  let logger: DeepMockProxy<PinoLogger>;

  const userId = "11111111-1111-1111-1111-111111111111";
  const providerSub = "auth0|abc123";
  const staff = { id: "99999999-9999-9999-9999-999999999999", name: "Alex Smith", role: "MODERATOR" } as never;
  const now = new Date("2026-06-10T12:00:00.000Z");

  const nativeClientId = "native-app-client-id";
  const adminClientId = "dashboard-client-id";

  /** What JwtAuthGuard hands over: whether the route is marked @DashboardOnly(). */
  const appRoute = { dashboardOnly: false } as RequestToAuthenticate;
  const dashboardRoute = { dashboardOnly: true } as RequestToAuthenticate;

  const payload: JwtPayloadDto = {
    sub: providerSub,
    iat: 1710000000,
    exp: 1710003600,
    azp: nativeClientId,
  };

  const resolvedUser: UserWithDetails = {
    id: userId,
    providerSub,
    deletionStartedAt: null,
    auth0DeletedAt: null,
    deletionPhotoPolicy: null,
    deletionAttempts: 0,
    deletionClaimedUntil: null,
    termsAcceptedAt: null,
    suspendedAt: null,
    createdAt: now,
    updatedAt: now,
    details: null,
  };

  const createStrategy = async (dashboardClientId?: string): Promise<JwtStrategy> => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        JwtStrategy,
        {
          provide: ConfigService,
          useValue: {
            get: (key: string) => (key === "auth0.adminClientId" ? dashboardClientId : undefined),
            getOrThrow: jest.fn((key: string) => {
              const config: Record<string, string> = {
                "auth0.domain": "test.example.auth0.com",
                "auth0.audience": "https://api.test.example.com",
                "auth0.jwksUri": "https://test.example.auth0.com/.well-known/jwks.json",
                "auth0.nativeClientId": nativeClientId,
              };

              if (!(key in config)) {
                throw new Error(`Config key "${key}" not found`);
              }

              return config[key];
            }),
          },
        },
        {
          provide: UsersService,
          useValue: usersService,
        },
        {
          provide: PrismaService,
          useValue: prisma,
        },
        {
          provide: SigningKeySet,
          useValue: mockDeep<SigningKeySet>(),
        },
        {
          provide: PinoLogger,
          useValue: logger,
        },
      ],
    }).compile();

    return module.get<JwtStrategy>(JwtStrategy);
  };

  beforeEach(async () => {
    usersService = mockDeep<UsersService>();
    prisma = mockDeep<PrismaClient>();
    logger = mockDeep<PinoLogger>();
    strategy = await createStrategy();
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe("validate", () => {
    it("resolves the user by provider sub and returns the authenticated user", async () => {
      usersService.resolveByProviderSub.mockResolvedValue(resolvedUser);

      const result = await strategy.validate(appRoute, payload);

      expect(usersService.resolveByProviderSub).toHaveBeenCalledWith(providerSub, payload.iat);
      expect(result).toEqual({ id: userId, sub: providerSub, suspended: false, deletionInProgress: false });
    });

    it("marks an account whose deletion has started, for JwtAuthGuard to refuse", async () => {
      usersService.resolveByProviderSub.mockResolvedValue({ ...resolvedUser, deletionStartedAt: new Date() });

      await expect(strategy.validate(appRoute, payload)).resolves.toMatchObject({ deletionInProgress: true });
    });

    it("marks a suspended account, for JwtAuthGuard to refuse", async () => {
      usersService.resolveByProviderSub.mockResolvedValue({ ...resolvedUser, suspendedAt: new Date() });

      await expect(strategy.validate(appRoute, payload)).resolves.toMatchObject({ suspended: true });
    });

    it("uses the resolved user id rather than the jwt subject as id", async () => {
      const otherUserId = "33333333-3333-3333-3333-333333333333";
      usersService.resolveByProviderSub.mockResolvedValue({
        ...resolvedUser,
        id: otherUserId,
      });

      const result = await strategy.validate(appRoute, payload);

      expect(result.id).toBe(otherUserId);
      expect(result.sub).toBe(providerSub);
    });

    it("rethrows when user resolution fails", async () => {
      const error = new Error("Database unavailable");
      usersService.resolveByProviderSub.mockRejectedValue(error);

      await expect(strategy.validate(appRoute, payload)).rejects.toThrow(error);
      expect(usersService.resolveByProviderSub).toHaveBeenCalledWith(providerSub, payload.iat);
    });

    describe("refuses a token that isn't the app's, before resolving anyone", () => {
      const expectRefused = async (claims: JwtPayloadDto, reason: string) => {
        await expect(strategy.validate(appRoute, claims)).rejects.toEqual(
          new UnauthorizedException(RESPONSE_TEMPLATES.TOKEN_REJECTED(reason)),
        );
        expect(usersService.resolveByProviderSub).not.toHaveBeenCalled();
      };

      it("a machine-to-machine token, even one naming the app", async () => {
        await expectRefused(
          { ...payload, sub: "m2m-client@clients", gty: "client-credentials" },
          "a client-credentials (machine-to-machine) token",
        );
      });

      it("a token issued to another application of the tenant", async () => {
        await expectRefused({ ...payload, azp: "other-client-id" }, "issued to client other-client-id, not the app");
      });

      it("a token that names no application", async () => {
        await expectRefused({ ...payload, azp: undefined }, "issued to client none, not the app");
      });
    });

    it("propagates UnauthorizedException when the identity is tombstoned or deleting", async () => {
      usersService.resolveByProviderSub.mockRejectedValue(new UnauthorizedException());

      await expect(strategy.validate(appRoute, payload)).rejects.toThrow(new UnauthorizedException());
    });
  });

  describe("validate, with the dashboard's client configured", () => {
    const dashboardPayload: JwtPayloadDto = { ...payload, azp: adminClientId };

    const expectRefused = async (
      route: RequestToAuthenticate,
      claims: JwtPayloadDto,
      refusal: UnauthorizedException | ApiException,
    ) => {
      await expect(strategy.validate(route, claims)).rejects.toEqual(refusal);
      expect(usersService.resolveByProviderSub).not.toHaveBeenCalled();
      expect(prisma.staff.findFirst).not.toHaveBeenCalled();
    };

    beforeEach(async () => {
      strategy = await createStrategy(adminClientId);
    });

    it("looks up the staff member of a dashboard token, without creating an account in the app", async () => {
      prisma.staff.findFirst.mockResolvedValue(staff);

      const result = await strategy.validate(dashboardRoute, dashboardPayload);

      expect(result).toEqual({ id: "99999999-9999-9999-9999-999999999999", sub: providerSub });
      expect(prisma.staff.findFirst).toHaveBeenCalledWith({
        where: { providerSub, disabledAt: null, role: { in: ["MODERATOR", "ADMIN"] } },
        select: { id: true, name: true, role: true },
      });
      expect(usersService.resolveByProviderSub).not.toHaveBeenCalled();
      expect(prisma.user.findUnique).not.toHaveBeenCalled();
    });

    it("refuses a dashboard token of anyone who isn't staff, or is disabled", async () => {
      prisma.staff.findFirst.mockResolvedValue(null);

      await expect(strategy.validate(dashboardRoute, dashboardPayload)).rejects.toMatchObject({
        status: 403,
        response: { code: "PLATFORM_MODERATOR_ONLY" },
      });
      expect(usersService.resolveByProviderSub).not.toHaveBeenCalled();
    });

    it("still takes the app's token on every other route", async () => {
      usersService.resolveByProviderSub.mockResolvedValue(resolvedUser);

      await expect(strategy.validate(appRoute, payload)).resolves.toMatchObject({ id: userId });
      expect(prisma.staff.findFirst).not.toHaveBeenCalled();
    });

    it("refuses the app's token on a dashboard route with 403, before looking anyone up", async () => {
      await expectRefused(
        dashboardRoute,
        payload,
        new ApiException("TOKEN_NOT_FOR_ROUTE", { issuedTo: "app", takes: "dashboard" }),
      );
    });

    it.each([
      ["is not marked", appRoute],
      ["says nothing", {} as RequestToAuthenticate],
    ])("refuses a dashboard token with 403 on a route that %s, before looking anyone up", async (_case, route) => {
      await expectRefused(
        route,
        dashboardPayload,
        new ApiException("TOKEN_NOT_FOR_ROUTE", { issuedTo: "dashboard", takes: "app" }),
      );
    });

    it.each([
      ["app", appRoute],
      ["dashboard", dashboardRoute],
    ])("refuses a machine-to-machine token naming the dashboard with 401 on the %s's routes", async (_case, route) => {
      await expectRefused(
        route,
        { ...dashboardPayload, gty: "client-credentials" },
        new UnauthorizedException(RESPONSE_TEMPLATES.TOKEN_REJECTED("a client-credentials (machine-to-machine) token")),
      );
    });

    it.each([
      ["another application's token", "other-client-id", "other-client-id"],
      ["a token that names no application", undefined, "none"],
    ])("refuses %s with 401 on a dashboard route", async (_case, azp, named) => {
      await expectRefused(
        dashboardRoute,
        { ...payload, azp },
        new UnauthorizedException(
          RESPONSE_TEMPLATES.TOKEN_REJECTED(`issued to client ${named}, not the app or the dashboard`),
        ),
      );
    });
  });

  describe("while the dashboard's client is not configured", () => {
    it("takes the app's token on a dashboard route, and looks for staff with it", async () => {
      prisma.staff.findFirst.mockResolvedValue(staff);

      await expect(strategy.validate(dashboardRoute, payload)).resolves.toMatchObject({
        id: "99999999-9999-9999-9999-999999999999",
      });
      expect(usersService.resolveByProviderSub).not.toHaveBeenCalled();
    });

    it.each([
      ["the dashboard's id", adminClientId],
      ["no application", undefined],
    ])("refuses a token naming %s with 401 on a dashboard route", async (_case, azp) => {
      await expect(strategy.validate(dashboardRoute, { ...payload, azp })).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      expect(usersService.resolveByProviderSub).not.toHaveBeenCalled();
      expect(prisma.staff.findFirst).not.toHaveBeenCalled();
    });

    it("says so once at boot, and says nothing when it is configured", async () => {
      strategy.onApplicationBootstrap();

      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(
        { event: "auth.dashboard_client.not_configured" },
        expect.stringContaining("AUTH0_ADMIN_CLIENT_ID"),
      );

      logger.warn.mockClear();
      (await createStrategy(adminClientId)).onApplicationBootstrap();
      expect(logger.warn).not.toHaveBeenCalled();
    });
  });
});
