import { AbilityBuilder } from "@casl/ability";
import { createPrismaAbility } from "@casl/prisma";
import { Injectable } from "@nestjs/common";
import { defineEventAbilities } from "src/events/events.abilities";
import { defineReportAbilities } from "src/moderation/reports.abilities";
import { definePhotoAbilities } from "src/photos/photos.abilities";
import { PrismaService } from "src/prisma/prisma.service";
import { AbilityUserContext, AppAbility } from "./ability.types";

@Injectable()
export class AbilityFactory {
  constructor(private readonly prisma: PrismaService) {}

  createForUser(user: AbilityUserContext): AppAbility {
    const { can, build } = new AbilityBuilder<AppAbility>(createPrismaAbility);

    defineEventAbilities(can, user);
    definePhotoAbilities(can, user);
    defineReportAbilities(can, user);

    return build();
  }

  async createForCaller(callerId: string): Promise<AppAbility> {
    const isOnboarded = await this.isUserOnboarded(callerId);
    return this.createForUser({ id: callerId, isOnboarded });
  }

  /** Asked with every request, so it is one query: a user without a profile row is not found by it. */
  private async isUserOnboarded(userId: string): Promise<boolean> {
    const onboarded = await this.prisma.user.findUnique({
      where: { id: userId, details: { isNot: null } },
      select: { id: true },
    });

    return onboarded !== null;
  }
}
