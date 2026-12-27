import { request as httpRequest, Agent, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Controller, Get, type INestApplication, Injectable, type OnApplicationShutdown } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { PinoLogger } from "nestjs-pino";
import { configureServer, KEEP_ALIVE_TIMEOUT_MS, STOP_DEADLINE_MS } from "./app.server";
import { backgroundWorkDone, trackBackgroundWork } from "./common/shutdown/background-work";

let events: string[] = [];
let finishRequest: () => void;
let requestStarted: Promise<void>;
let markStarted: () => void;

@Controller()
class SlowController {
  @Get("slow")
  async slow() {
    markStarted();
    await new Promise<void>((resolve) => (finishRequest = resolve));
    events.push("request answered");
    return { ok: true };
  }
}

/** Stands in for PrismaService, which closes the same way. */
@Injectable()
class FakeDatabase implements OnApplicationShutdown {
  async onApplicationShutdown() {
    await backgroundWorkDone();
    events.push("database closed");
  }
}

describe("configureServer", () => {
  const logger = { info: jest.fn(), error: jest.fn() };
  const agent = new Agent({ keepAlive: true });
  let app: INestApplication;
  let server: Server;
  let exit: jest.SpyInstance;
  let exited: Promise<number>;

  const get = (path: string) =>
    new Promise<number | undefined>((resolve, reject) => {
      const { port } = server.address() as AddressInfo;
      httpRequest({ host: "127.0.0.1", port, path, agent }, (res: IncomingMessage) => {
        res.resume().on("end", () => resolve(res.statusCode));
      })
        .on("error", reject)
        .end();
    });

  beforeEach(async () => {
    jest.clearAllMocks();
    events = [];
    requestStarted = new Promise((resolve) => (markStarted = resolve));
    exited = new Promise((resolve) => {
      exit = jest.spyOn(process, "exit").mockImplementation(((code: number) => resolve(code)) as never);
    });
    const moduleRef = await Test.createTestingModule({
      controllers: [SlowController],
      providers: [FakeDatabase, { provide: PinoLogger, useValue: logger }],
    }).compile();
    app = moduleRef.createNestApplication();
    await configureServer(app);
    await app.listen(0, "127.0.0.1");
    server = app.getHttpServer() as Server;
  });

  afterEach(async () => {
    agent.destroy();
    await app.close();
    exit.mockRestore();
  });

  it("keeps idle connections longer than an AWS load balancer (60 s) or Render (75 s) does", () => {
    expect(server.keepAliveTimeout).toBe(KEEP_ALIVE_TIMEOUT_MS);
    expect(KEEP_ALIVE_TIMEOUT_MS).toBeGreaterThan(75_000);
  });

  it("asked to stop, answers the request in progress, lets background work end, then closes the database and exits", async () => {
    const answer = get("/slow");
    await requestStarted;
    let finishWork!: () => void;
    void trackBackgroundWork(
      new Promise<void>((resolve) => (finishWork = resolve)).then(() => events.push("job ended")),
    );

    process.emit("SIGTERM");
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(events).toEqual([]);

    finishRequest();
    await expect(answer).resolves.toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(events).toEqual(["request answered"]);

    finishWork();
    await expect(exited).resolves.toBe(0);
    expect(events).toEqual(["request answered", "job ended", "database closed"]);
  });

  it("gives up before ECS kills it, and says that work was cut", async () => {
    expect(STOP_DEADLINE_MS).toBeLessThan(30_000);
    const timeout = jest.spyOn(global, "setTimeout");
    const answer = get("/slow");
    await requestStarted;

    process.emit("SIGTERM");
    const deadline = timeout.mock.calls.find(([, ms]) => ms === STOP_DEADLINE_MS);
    timeout.mockRestore();
    (deadline?.[0] as () => void)();

    await expect(exited).resolves.toBe(1);
    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ event: "app.stop.timed_out" }),
      expect.any(String),
    );
    finishRequest();
    await answer;
  });
});
