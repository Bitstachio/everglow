import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { Request } from "express";
import { AuthenticatedUser } from "src/auth/auth.types";
import { JwtAuthGuard } from "src/auth/jwt-auth.guard";
import { RESPONSE_TEMPLATES } from "src/common/constants/templates.constants";
import { resolveAuthenticatedUser } from "./auth.fixtures";

export const TEST_AUTH_HEADER = "authorization";

/**
 * Lightweight JWT stand-in for HTTP integration tests.
 * Maps known Bearer tokens to authenticated users; defaults to the primary test user.
 *
 * The account checks are the production ones: the resolved user goes through
 * `JwtAuthGuard.handleRequest`, so a token from `auth.fixtures.ts` whose user is
 * suspended or being deleted gets the real answer (403 ACCOUNT_SUSPENDED unless
 * the route is marked `@AllowSuspended()`, 401 ACCOUNT_DELETION_IN_PROGRESS
 * unless it is marked `@AllowDeletionInProgress()`). Passport and signature
 * checks are skipped.
 */
@Injectable()
export class TestJwtAuthGuard implements CanActivate {
  private readonly jwtAuthGuard: JwtAuthGuard;

  constructor(reflector: Reflector) {
    this.jwtAuthGuard = new JwtAuthGuard(reflector);
  }

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request & { user?: AuthenticatedUser }>();
    const authorization = request.headers[TEST_AUTH_HEADER];

    const token =
      typeof authorization === "string" && authorization.startsWith("Bearer ")
        ? authorization.slice("Bearer ".length).trim()
        : "";
    if (!token) {
      // Passport's own reason when there is no token.
      throw new UnauthorizedException(RESPONSE_TEMPLATES.TOKEN_REJECTED("Error: No auth token"));
    }

    request.user = this.jwtAuthGuard.handleRequest(null, resolveAuthenticatedUser(token), undefined, context);
    return true;
  }
}
