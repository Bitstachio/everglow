import { Injectable, OnApplicationBootstrap, UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PassportStrategy } from "@nestjs/passport";
import { Request } from "express";
import { PinoLogger } from "nestjs-pino";
import { ExtractJwt, Strategy } from "passport-jwt";
import { RESPONSE_TEMPLATES } from "src/common/constants/templates.constants";
import { ApiException } from "src/common/errors/api.exception";
import { findWorkingModerator } from "src/moderation/platform-team";
import { PrismaService } from "src/prisma/prisma.service";
import { UsersService } from "src/users/users.service";
import { AuthenticatedUser, RequestToAuthenticate } from "./auth.types";
import { JwtPayloadDto } from "./jwt-payload.dto";
import { SigningKeySet } from "./signing-key-set";

/** The token's header, read without verifying it; undefined when it isn't a JWT. */
const headerOf = (token: string): { kid?: unknown; alg?: unknown } | undefined => {
  try {
    const header: unknown = JSON.parse(Buffer.from(token.split(".")[0] ?? "", "base64url").toString("utf8"));
    return typeof header === "object" && header !== null ? header : undefined;
  } catch {
    return undefined;
  }
};

/**
 * The refusal jsonwebtoken gives a token whose algorithm isn't in `algorithms`,
 * so every algorithm but RS256 is logged with one reason.
 */
const invalidAlgorithm = (): Error => Object.assign(new Error("invalid algorithm"), { name: "JsonWebTokenError" });

/** Who a token was issued to. Both are a person's session; the routes they open are different. */
type TokenClient = "app" | "dashboard";

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) implements OnApplicationBootstrap {
  private readonly nativeClientId: string;
  /** Undefined until the dashboard has its Auth0 application: then no token is the dashboard's. */
  private readonly adminClientId: string | undefined;

  constructor(
    configService: ConfigService,
    private usersService: UsersService,
    private readonly prisma: PrismaService,
    signingKeys: SigningKeySet,
    private readonly logger: PinoLogger,
  ) {
    const domain = configService.getOrThrow<string>("auth0.domain");
    const audience = configService.getOrThrow<string>("auth0.audience");

    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      secretOrKeyProvider: (
        _request: Request,
        rawJwtToken: string,
        done: (err: Error | null, key?: string) => void,
      ) => {
        const header = headerOf(rawJwtToken);
        // Not a JWT: no key, and jsonwebtoken says it is malformed.
        if (!header) return done(null);
        // Not RS256 (HS256 keyed with our public key, "none", …): refused here with
        // jsonwebtoken's own reason. With no key, jsonwebtoken would blame a missing key.
        if (header.alg !== "RS256") return done(invalidAlgorithm());

        // A key id the set doesn't have is the token's fault: refused with that
        // reason. No key set at all is ours (SigningKeysUnavailableError), and
        // the guard answers 503.
        signingKeys.keyFor(typeof header.kid === "string" ? header.kid : undefined).then(
          (key) => done(null, key),
          (error: Error) => done(error),
        );
      },
      audience,
      issuer: `https://${domain}/`,
      algorithms: ["RS256"],
      ignoreExpiration: false,
      // validate() needs what JwtAuthGuard left on the request about the route.
      passReqToCallback: true,
    });

    this.logger.setContext(JwtStrategy.name);
    this.nativeClientId = configService.getOrThrow<string>("auth0.nativeClientId");
    this.adminClientId = configService.get<string>("auth0.adminClientId");
  }

  /**
   * Said once at boot, since /admin is then open to a kind of token it is not
   * meant for. Never in production, which doesn't start without it (env.ts).
   */
  onApplicationBootstrap(): void {
    if (this.adminClientId !== undefined) return;

    this.logger.warn(
      { event: "auth.dashboard_client.not_configured" },
      "The admin dashboard's Auth0 client is not configured: /admin takes the phone app's tokens. " +
        "Set AUTH0_ADMIN_CLIENT_ID to take only the dashboard's.",
    );
  }

  async validate(request: RequestToAuthenticate, payload: JwtPayloadDto): Promise<AuthenticatedUser> {
    // Both refusals come before anyone is looked up, so neither can create a User row.
    this.assertOpenTo(this.clientOf(payload), request);

    if (request.dashboardOnly === true) return this.findStaff(payload.sub);

    // The issue time lets a tombstoned identity tell an old token from a new sign-in.
    const user = await this.usersService.resolveByProviderSub(payload.sub, payload.iat);
    return {
      id: user.id,
      sub: payload.sub,
      suspended: user.suspendedAt != null,
      deletionInProgress: user.deletionStartedAt != null,
    };
  }

  /**
   * Who a dashboard route is for: staff, whether or not they use the app. What
   * happened to an account of theirs there, such as a suspension, doesn't count.
   */
  private async findStaff(sub: string): Promise<AuthenticatedUser> {
    const staff = await findWorkingModerator(this.prisma, { providerSub: sub });
    if (!staff) throw new ApiException("PLATFORM_MODERATOR_ONLY");
    return { id: staff.id, sub };
  }

  /**
   * Refuses a verified token that is no person's session with us: a
   * machine-to-machine grant, or one issued to another application of the tenant.
   */
  private clientOf(payload: JwtPayloadDto): TokenClient {
    if (payload.gty === "client-credentials") {
      throw new UnauthorizedException(
        RESPONSE_TEMPLATES.TOKEN_REJECTED("a client-credentials (machine-to-machine) token"),
      );
    }
    if (payload.azp === this.nativeClientId) return "app";
    if (this.adminClientId !== undefined && payload.azp === this.adminClientId) return "dashboard";

    const issuedTo = typeof payload.azp === "string" ? payload.azp : "none";
    const ours = this.adminClientId === undefined ? "the app" : "the app or the dashboard";
    throw new UnauthorizedException(RESPONSE_TEMPLATES.TOKEN_REJECTED(`issued to client ${issuedTo}, not ${ours}`));
  }

  /**
   * Refuses the app's token on a dashboard route and the dashboard's on any
   * other. 403 rather than 401: the token is good and signing in again would
   * bring the same kind, and a 401 makes the phone app sign its user out.
   */
  private assertOpenTo(client: TokenClient, request: RequestToAuthenticate): void {
    const expected: TokenClient =
      request.dashboardOnly === true && this.adminClientId !== undefined ? "dashboard" : "app";
    if (client !== expected) throw new ApiException("TOKEN_NOT_FOR_ROUTE", { issuedTo: client, takes: expected });
  }
}
