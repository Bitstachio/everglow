import {
  CanActivate,
  ExecutionContext,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { AuthGuard } from "@nestjs/passport";
import { ApiException } from "src/common/errors/api.exception";
import { ALLOW_DELETION_IN_PROGRESS_KEY, ALLOW_SUSPENDED_KEY } from "./allow-suspended.decorator";
import { AuthenticatedUser, RequestToAuthenticate } from "./auth.types";
import { DASHBOARD_ONLY_KEY } from "./dashboard-only.decorator";
import { Request } from "express";
import { ExtractJwt } from "passport-jwt";
import { RESPONSE_TEMPLATES } from "src/common/constants/templates.constants";
import { SigningKeysUnavailableError } from "./signing-keys-unavailable.error";

/**
 * Why passport refused the token: "No auth token", jsonwebtoken's verdict
 * ("jwt expired", "invalid signature", "jwt audience invalid. expected: …"),
 * or the key lookup's ("Unable to find a signing key that matches '…'"). An
 * expired or not-yet-valid token also says when.
 */
const refusalOf = (info: unknown): string => {
  if (!(info instanceof Error)) return "passport gave no reason";

  const { expiredAt, date } = info as Error & { expiredAt?: unknown; date?: unknown };
  if (expiredAt instanceof Date) return `${info.name}: ${info.message} at ${expiredAt.toISOString()}`;
  if (date instanceof Date) return `${info.name}: ${info.message} until ${date.toISOString()}`;
  return `${info.name}: ${info.message}`;
};

/**
 * The issuer and audience the token claims, read without verifying it and used
 * for nothing but the log line. A client signed in against the wrong Auth0
 * tenant or API shows up here, where a bad signature alone wouldn't say why.
 */
const claimedOriginOf = (token: string): string | undefined => {
  try {
    const payload = Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8");
    const { iss, aud } = JSON.parse(payload) as { iss?: unknown; aud?: unknown };
    const audiences = [aud].flat().filter((value): value is string => typeof value === "string");
    return `issuer ${typeof iss === "string" ? iss : "none"}, audience ${audiences.join(" ") || "none"}`;
  } catch {
    return undefined;
  }
};

/**
 * `AuthGuard("jwt")` with a reason on every 401. Passport tells the guard why
 * it refused the token, and the default `handleRequest` drops that for a bare
 * 401. The reason only reaches the request's log line: the client gets
 * `UNAUTHORIZED` and signs in again. A token we couldn't check at all is a 503
 * instead, so an Auth0 outage doesn't sign everyone out.
 *
 * It takes only the phone app's tokens, unless the controller is marked
 * `@DashboardOnly()`. JwtStrategy does the refusing, before it looks anyone up.
 */
@Injectable()
export class JwtAuthGuard extends AuthGuard("jwt") {
  constructor(private readonly reflector: Reflector) {
    super();
  }

  canActivate(context: ExecutionContext): ReturnType<CanActivate["canActivate"]> {
    // Always assigned, so a route that says nothing is the phone app's.
    context.switchToHttp().getRequest<RequestToAuthenticate>().dashboardOnly = this.allows(context, DASHBOARD_ONLY_KEY);
    return super.canActivate(context);
  }

  handleRequest<TUser>(err: Error | null, user: TUser | false, info: unknown, context: ExecutionContext): TUser {
    // validate() threw: a 401 that already has its reason, or a server failure.
    if (err) throw err;
    if (user) {
      const caller = user as unknown as AuthenticatedUser;
      // An account being deleted may only ask again for its deletion, which
      // resumes the saga (docs/account-deletion.md §4). Checked before the
      // suspension: a suspended account that started deleting itself is going.
      if (caller.deletionInProgress && !this.allows(context, ALLOW_DELETION_IN_PROGRESS_KEY)) {
        throw new ApiException("ACCOUNT_DELETION_IN_PROGRESS");
      }
      // A suspended account reads and deletes itself, nothing else (docs/moderation.md §8).
      if (caller.suspended && !this.allows(context, ALLOW_SUSPENDED_KEY)) {
        throw new ApiException("ACCOUNT_SUSPENDED");
      }
      return user;
    }

    if (info instanceof SigningKeysUnavailableError) {
      throw new ServiceUnavailableException(RESPONSE_TEMPLATES.SIGNING_KEYS_UNAVAILABLE(info.message), {
        cause: info.cause,
      });
    }

    const token = ExtractJwt.fromAuthHeaderAsBearerToken()(context.switchToHttp().getRequest<Request>());
    const origin = token ? claimedOriginOf(token) : undefined;
    const refusal = refusalOf(info);
    throw new UnauthorizedException(
      RESPONSE_TEMPLATES.TOKEN_REJECTED(origin ? `${refusal} (token claims ${origin})` : refusal),
    );
  }

  private allows(context: ExecutionContext, key: string): boolean {
    return this.reflector.getAllAndOverride<boolean>(key, [context.getHandler(), context.getClass()]) === true;
  }
}
