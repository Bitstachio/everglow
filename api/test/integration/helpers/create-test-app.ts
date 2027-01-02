import { INestApplication } from "@nestjs/common";
import { SchedulerRegistry } from "@nestjs/schedule";
import { Test, TestingModuleBuilder } from "@nestjs/testing";
import { DeepMockProxy, mockDeep } from "jest-mock-extended";
import { PrismaClient } from "generated/prisma/client";
import { AppModule } from "src/app.module";
import { configureApp } from "src/app.setup";
import { JwtAuthGuard } from "src/auth/jwt-auth.guard";
import { JwtStrategy } from "src/auth/jwt.strategy";
import { EvidenceService } from "src/moderation/evidence/evidence.service";
import { buildEvidenceServiceMock, EvidenceServiceMock } from "src/moderation/evidence/testing/evidence-service.mock";
import { NotificationsService } from "src/notifications/notifications.service";
import { JobLockService } from "src/prisma/job-lock.service";
import { PrismaService } from "src/prisma/prisma.service";
import { buildJobLockMock } from "src/prisma/testing/job-lock.mock";
import { TestJwtAuthGuard } from "./test-jwt-auth.guard";

export type TestAppContext = {
  app: INestApplication;
  prisma: DeepMockProxy<PrismaClient>;
  /** Nothing is reported unless a test says so: every object may be deleted. */
  evidence: EvidenceServiceMock;
};

/** Outbox writes need a real Notification table; these suites mock Prisma. */
const notificationsStub = {
  notify: jest.fn().mockResolvedValue(0),
  notifyReportToCheck: jest.fn().mockResolvedValue(0),
  notifyNow: jest.fn().mockResolvedValue(0),
  notifyPhotoRemoved: jest.fn().mockResolvedValue(0),
  kick: jest.fn(),
};

export const createTestApp = async (
  configureModule?: (builder: TestingModuleBuilder) => TestingModuleBuilder,
): Promise<TestAppContext> => {
  const prisma = mockDeep<PrismaClient>();
  const evidence = buildEvidenceServiceMock();

  let builder = Test.createTestingModule({
    imports: [AppModule],
  })
    .overrideGuard(JwtAuthGuard)
    .useClass(TestJwtAuthGuard)
    .overrideProvider(JwtStrategy)
    .useValue({ validate: jest.fn() })
    .overrideProvider(PrismaService)
    .useValue(prisma)
    // Its own client would look for a real database when a cron fires during a run.
    .overrideProvider(JobLockService)
    .useValue(buildJobLockMock())
    .overrideProvider(EvidenceService)
    .useValue(evidence)
    .overrideProvider(NotificationsService)
    .useValue(notificationsStub);

  if (configureModule) {
    builder = configureModule(builder);
  }

  const moduleFixture = await builder.compile();
  const app = moduleFixture.createNestApplication();

  configureApp(app);

  await app.init();
  // The real jobs are registered, but a run that crosses the hour must not fire
  // them in the middle of a test: they share its mocks and its call counts.
  for (const job of app.get(SchedulerRegistry).getCronJobs().values()) await job.stop();

  // Supertest starts a server that is not listening yet itself, for every
  // request, on all interfaces, and then calls 127.0.0.1. macOS may give it a
  // port that another program already holds on 127.0.0.1, and that program then
  // answers the test's request. Holding the port on 127.0.0.1 rules that out.
  await app.listen(0, "127.0.0.1");

  return { app, prisma, evidence };
};
