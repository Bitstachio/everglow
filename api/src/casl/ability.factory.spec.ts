import { Test, TestingModule } from "@nestjs/testing";
import { PrismaClient } from "generated/prisma/client";
import { DeepMockProxy, mockDeep } from "jest-mock-extended";
import { EVENT_ACTIONS, EVENT_SUBJECT } from "src/events/events.abilities";
import { REPORT_ACTIONS, REPORT_SUBJECT } from "src/moderation/reports.abilities";
import { PHOTO_ACTIONS, PHOTO_SUBJECT } from "src/photos/photos.abilities";
import { PrismaService } from "src/prisma/prisma.service";
import { UserWithDetails } from "src/users/users.types";
import { AbilityFactory } from "./ability.factory";

describe("AbilityFactory", () => {
  let factory: AbilityFactory;
  let prisma: DeepMockProxy<PrismaClient>;

  const callerId = "11111111-1111-1111-1111-111111111111";
  const now = new Date("2026-06-10T12:00:00.000Z");

  const callerWithoutDetails: UserWithDetails = {
    id: callerId,
    providerSub: "auth0|caller",
    deletionStartedAt: null,
    auth0DeletedAt: null,
    deletionPhotoPolicy: null,
    deletionAttempts: 0,
    deletionClaimedUntil: null,
    termsAcceptedAt: null,
    platformRole: null,
    suspendedAt: null,
    createdAt: now,
    updatedAt: now,
    details: null,
  };

  const callerWithDetails: UserWithDetails = {
    ...callerWithoutDetails,
    details: {
      id: "33333333-3333-3333-3333-333333333333",
      userId: callerId,
      username: "caller",
      name: "Caller",
      avatarS3Key: null,
      avatarSha256: null,
      createdAt: now,
      updatedAt: now,
    },
  };

  beforeEach(async () => {
    prisma = mockDeep<PrismaClient>();

    const module: TestingModule = await Test.createTestingModule({
      providers: [AbilityFactory, { provide: PrismaService, useValue: prisma }],
    }).compile();

    factory = module.get(AbilityFactory);
  });

  describe("createForCaller", () => {
    it("grants abilities when the caller has completed onboarding", async () => {
      prisma.user.findUnique.mockResolvedValue(callerWithDetails);

      const ability = await factory.createForCaller(callerId);

      expect(ability.can(EVENT_ACTIONS.CREATE, EVENT_SUBJECT)).toBe(true);
      expect(prisma.user.findUnique).toHaveBeenCalledWith({
        where: { id: callerId, details: { isNot: null } },
        select: { id: true },
      });
    });

    it("grants no abilities when the caller has not completed onboarding", async () => {
      prisma.user.findUnique.mockResolvedValue(null);

      const ability = await factory.createForCaller(callerId);

      expect(ability.can(EVENT_ACTIONS.CREATE, EVENT_SUBJECT)).toBe(false);
    });

    it("builds photo and report rules as well as event rules for an onboarded caller, and none for one who has not onboarded", async () => {
      /** Each rule as "action Subject", in the order the factory added them. */
      const rulesOf = (ability: Awaited<ReturnType<AbilityFactory["createForCaller"]>>) =>
        ability.rules.map(({ action, subject }) => `${String(action)} ${String(subject)}`);
      prisma.user.findUnique.mockResolvedValueOnce(callerWithDetails).mockResolvedValueOnce(null);

      const onboarded = await factory.createForCaller(callerId);
      const notOnboarded = await factory.createForCaller(callerId);

      expect(rulesOf(onboarded)).toEqual([
        `${EVENT_ACTIONS.CREATE} ${EVENT_SUBJECT}`,
        `${EVENT_ACTIONS.READ} ${EVENT_SUBJECT}`,
        `${EVENT_ACTIONS.DELETE} ${EVENT_SUBJECT}`,
        `${EVENT_ACTIONS.UPDATE} ${EVENT_SUBJECT}`,
        `${PHOTO_ACTIONS.READ} ${PHOTO_SUBJECT}`,
        `${PHOTO_ACTIONS.CREATE} ${PHOTO_SUBJECT}`,
        `${PHOTO_ACTIONS.DELETE} ${PHOTO_SUBJECT}`,
        `${PHOTO_ACTIONS.DELETE} ${PHOTO_SUBJECT}`,
        `${REPORT_ACTIONS.CREATE} ${REPORT_SUBJECT}`,
        `${REPORT_ACTIONS.READ} ${REPORT_SUBJECT}`,
        `${REPORT_ACTIONS.UPDATE} ${REPORT_SUBJECT}`,
      ]);
      expect(onboarded.can(PHOTO_ACTIONS.CREATE, PHOTO_SUBJECT)).toBe(true);
      expect(onboarded.can(REPORT_ACTIONS.CREATE, REPORT_SUBJECT)).toBe(true);
      expect(notOnboarded.rules).toEqual([]);
    });

    it("grants no abilities when the caller does not exist", async () => {
      prisma.user.findUnique.mockResolvedValue(null);

      const ability = await factory.createForCaller(callerId);

      expect(ability.can(EVENT_ACTIONS.CREATE, EVENT_SUBJECT)).toBe(false);
    });
  });
});
