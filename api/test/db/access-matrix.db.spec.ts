import "./access-matrix/matrix-env";
import { INestApplication } from "@nestjs/common";
import { PrismaClient } from "generated/prisma/client";
import request from "supertest";
import { App } from "supertest/types";
import { API_GLOBAL_PREFIX } from "src/swagger/swagger.config";
import { bootMatrixApp, signingKeys, tokenFor } from "./access-matrix/matrix-app";
import { expectedAnswers, MatrixRoute, ROUTES } from "./access-matrix/matrix-routes";
import { mayReceive, RESTRICTED } from "./access-matrix/matrix-secrets";
import {
  Caller,
  CALLERS,
  createWorld,
  deleteWorlds,
  EVENT_STATES,
  EventState,
  fingerprint,
  isDashboardCaller,
  SUB_PREFIX,
  World,
} from "./access-matrix/matrix-world";
import { describeDbSuite, newClient } from "./helpers";

jest.mock("jwks-rsa", () => ({
  JwksClient: jest.fn().mockImplementation(() => ({ getSigningKeys: () => Promise.resolve(signingKeys) })),
}));

type ApiBody = { data?: unknown; code?: string; message?: string };

// The whole API over HTTP on a real Postgres: every route, asked by every kind
// of caller, with the event in every state. The answers are the table in
// access-matrix/matrix-routes.ts. Along with each answer it checks that a
// refused request changed nothing, and that nobody is sent what is not theirs
// to see (access-matrix/matrix-secrets.ts).
describeDbSuite("access matrix")("Access matrix (Postgres)", () => {
  let app: INestApplication<App>;
  let client: PrismaClient;
  let planId: string;
  const created: World[] = [];
  /** A world is kept for the next request until one changes it. */
  const untouched = new Map<string, { world: World; before: string }>();

  const newWorld = async (
    state: EventState,
    { soleOrganizer = false, withoutReports = false } = {},
  ): Promise<World> => {
    const world = await createWorld(client, planId, { state, soleOrganizer, withoutReports });
    created.push(world);
    return world;
  };

  const ask = (method: string, path: string, caller: Caller, world: World, body?: object): request.Test => {
    const call = request(app.getHttpServer())
      [method.toLowerCase() as "get"](`/${API_GLOBAL_PREFIX}${path === "/" ? "" : path}`)
      .send(body);
    if (caller === "signedOut") return call;
    const client = isDashboardCaller(caller) ? process.env.AUTH0_ADMIN_CLIENT_ID : process.env.AUTH0_NATIVE_CLIENT_ID;
    return call.set("Authorization", `Bearer ${tokenFor(`${SUB_PREFIX}${world.ids[caller]}`, client)}`);
  };

  beforeAll(async () => {
    client = newClient();
    planId = (await client.plan.findFirstOrThrow({ where: { code: "FREE" }, orderBy: { version: "desc" } })).id;
    app = await bootMatrixApp();
    await app.listen(0, "127.0.0.1");
  });

  afterAll(async () => {
    await app.close();
    await deleteWorlds(client, created);
    await client.$disconnect();
  });

  it("has a row for every route the API serves", () => {
    const express = app.getHttpAdapter().getInstance() as {
      router: { stack: { route?: { path: string; methods: Record<string, boolean> } }[] };
    };
    // Middleware is listed under every method at once; a route of the API has one.
    const served = express.router.stack.flatMap(({ route }) => {
      const methods = Object.keys(route?.methods ?? {});
      return route && methods.length === 1
        ? [`${methods[0].toUpperCase()} ${route.path.slice(API_GLOBAL_PREFIX.length + 1) || "/"}`]
        : [];
    });

    expect(served.length).toBeGreaterThan(0);
    expect(ROUTES.map((route) => route.key).sort()).toEqual([...new Set(served)].sort());
  });

  const rows = ROUTES.flatMap((route) =>
    (route.aboutEvent ? EVENT_STATES : (["open"] as const)).map(
      (state) => [route.key, state, route] as [string, EventState, MatrixRoute],
    ),
  );

  it.each(rows)("%s, %s event", async (key, state, route) => {
    const answers: Partial<Record<Caller, string>> = {};
    const problems: string[] = [];

    for (const caller of CALLERS) {
      const options = { soleOrganizer: caller === "lastOrganizer", withoutReports: route.withoutReports ?? false };
      const slot = [state, options.soleOrganizer, options.withoutReports].join();
      const kept = untouched.get(slot);
      const world = kept?.world ?? (await newWorld(state, options));
      const before = kept?.before ?? (await fingerprint(client, world));

      const response = await ask(key.split(" ")[0], route.path(world), caller, world, route.body?.(world));
      const { data, code } = response.body as ApiBody;
      answers[caller] = [response.status, code].filter(Boolean).join(" ");

      if ((await fingerprint(client, world)) === before) untouched.set(slot, { world, before });
      else {
        untouched.delete(slot);
        if (response.status >= 400 || key.startsWith("GET")) problems.push(`${caller} changed something`);
      }

      const sent = JSON.stringify(data ?? null);
      for (const secret of RESTRICTED) {
        if (sent.includes(secret.value(world)) && !mayReceive(secret, { key, state, caller })) {
          problems.push(`${caller} was sent ${secret.what}`);
        }
      }
    }

    expect(answers).toEqual(expectedAnswers(route, state));
    expect(problems).toEqual([]);
  });

  describe("ids from another event", () => {
    let here: World;
    let there: World;
    let thereBefore: string;

    beforeAll(async () => {
      here = await newWorld("open");
      there = await newWorld("open");
      thereBefore = await fingerprint(client, there);
    });

    const member = (world: World) => `/events/${here.eventId}/participants/${world.ids.target}`;

    it.each([
      ["changing the role", "PUT", () => `${member(there)}/access`, { accessLevel: "VIEWER" }],
      ["removing", "DELETE", () => member(there), undefined],
      ["reporting", "POST", () => `${member(there)}/reports`, { reason: "HARASSMENT" }],
    ])("refuses %s of someone who is only in the other event", async (_what, method, path, body) => {
      const response = await ask(method, path(), "organizer", here, body).expect(403);

      expect((response.body as ApiBody).code).toBe("TARGET_NOT_A_MEMBER");
      expect(await fingerprint(client, there)).toBe(thereBefore);
    });

    it("leaves the other event's ban alone", async () => {
      await ask("DELETE", `/events/${here.eventId}/bans/${there.ids.banned}`, "organizer", here).expect(204);

      expect(await fingerprint(client, there)).toBe(thereBefore);
    });

    it("confirms an upload only through the event it was made for", async () => {
      const path = `/events/${there.eventId}/photos/confirm`;
      await client.eventAccess.create({
        data: { userId: here.ids.uploader, eventId: there.eventId, accessLevel: "PARTICIPANT" },
      });

      const response = await ask("POST", path, "uploader", here, { photoIds: [here.pendingPhotoId] }).expect(201);

      expect((response.body as { data: { status: string }[] }).data).toEqual([
        { photoId: here.pendingPhotoId, status: "NOT_FOUND" },
      ]);
      expect(await client.photo.findUnique({ where: { id: here.pendingPhotoId } })).toMatchObject({
        status: "PENDING",
      });
    });
  });

  describe.each(["open", "closed", "suspended", "underReview"] as const)("an organizer's block, %s event", (state) => {
    let world: World;

    const answerTo = async (caller: Caller, token: string) => {
      const join = await ask("POST", "/events/join", caller, world, { invitationUrl: token });
      const preview = await ask("GET", `/events/invites/${token}/preview`, caller, world);
      return [join, preview].map(({ status, body }) => {
        const { data, code, message } = body as ApiBody;
        return [status, code, message, (data as { state?: string } | null)?.state];
      });
    };

    beforeAll(async () => {
      world = await newWorld(state);
    });

    it("reads as an unknown link", async () => {
      expect(await answerTo("blocked", world.participantToken)).toEqual(await answerTo("stranger", "no-such-link"));
    });

    it("leaves what a removed person is told as it is", async () => {
      const removed = await answerTo("banned", world.participantToken);
      await client.userBlock.create({ data: { blockerId: world.ids.organizer, blockedId: world.ids.banned } });

      expect(await answerTo("banned", world.participantToken)).toEqual(removed);
    });
  });

  it("leaves a photo only the platform may look at out of an organizer's reach", async () => {
    const world = await newWorld("open");
    await client.report.update({
      where: { id: world.reports.photo },
      data: { reason: "NON_CONSENSUAL_INTIMATE_IMAGE", queue: "PLATFORM" },
    });
    const before = await fingerprint(client, world);

    for (const method of ["GET", "DELETE"]) {
      await ask(method, `/photos/${world.photoId}`, "organizer", world).expect(404);
    }

    expect(await fingerprint(client, world)).toBe(before);
  });
});
