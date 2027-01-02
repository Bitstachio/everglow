import { CanActivate, ExecutionContext, Injectable } from "@nestjs/common";
import type { Request } from "express";
import type { AuthenticatedUser } from "src/auth/auth.types";
import { ApiException } from "src/common/errors/api.exception";
import { PrismaService } from "src/prisma/prisma.service";
import { findWorkingModerator } from "../platform-team";

/**
 * Lets platform moderators and admins through, after JwtAuthGuard (docs/moderation.md
 * §8). They are read from the database on every request rather than from the
 * token, so disabling someone takes effect at once.
 */
@Injectable()
export class PlatformModeratorGuard implements CanActivate {
  constructor(private readonly prisma: PrismaService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const { user } = context.switchToHttp().getRequest<Request & { user?: AuthenticatedUser }>();
    if (!user) throw new ApiException("PLATFORM_MODERATOR_ONLY");

    if (!(await findWorkingModerator(this.prisma, { id: user.id }))) throw new ApiException("PLATFORM_MODERATOR_ONLY");

    return true;
  }
}
