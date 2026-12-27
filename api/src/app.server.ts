import type { Server } from "node:http";
import { type INestApplication, ShutdownSignal } from "@nestjs/common";
import { PinoLogger } from "nestjs-pino";

/**
 * How long an idle connection stays open. Longer than whatever is in front
 * keeps it (60 s on an AWS load balancer, up to 75 s on Render), so that is
 * always the side that closes: when the API closes first, a request can arrive
 * on a connection that is just closing, and the caller gets a 502.
 */
export const KEEP_ALIVE_TIMEOUT_MS = 120_000;

/** How long a stopping API may take. ECS kills a container 30 s after asking it to stop. */
export const STOP_DEADLINE_MS = 25_000;

/**
 * How the API behaves behind the load balancer. Asked to stop (SIGTERM on
 * every deploy), it starts no new scheduled job and takes no new connection,
 * answers the requests it has, lets background work end, closes the database
 * and exits. See docs/deployment.md.
 */
export const configureServer = async (app: INestApplication): Promise<void> => {
  const server = app.getHttpServer() as Server;
  server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS;

  const logger = await app.resolve(PinoLogger);
  const signals = [ShutdownSignal.SIGTERM, ShutdownSignal.SIGINT];
  const limitStop = (signal: string) => {
    for (const other of signals) process.removeListener(other, limitStop);
    // Stopping waits for every connection, and one that is answering now would otherwise stay open for a minute after.
    server.keepAliveTimeout = 1;
    logger.info({ event: "app.stop.started", signal }, "Asked to stop: finishing the work in progress");
    setTimeout(() => {
      logger.error(
        { event: "app.stop.timed_out", timeoutMs: STOP_DEADLINE_MS },
        "Stopped with work still in progress: it did not end in time",
      );
      process.exit(1);
    }, STOP_DEADLINE_MS).unref();
  };
  for (const signal of signals) process.on(signal, limitStop);

  // Exits by itself: as process 1 in a container, Node is not ended by the signal.
  app.enableShutdownHooks(signals, { useProcessExit: true });
};
