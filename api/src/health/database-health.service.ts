import { Injectable } from "@nestjs/common";
import { PinoLogger } from "nestjs-pino";
import { PrismaService } from "src/prisma/prisma.service";

/**
 * Longest wait for the database's answer. Short, so a database that hangs
 * counts as down soon, and well above what a hosted one that was asleep needs
 * to wake.
 */
export const DATABASE_CHECK_TIMEOUT_MS = 3_000;

/** How long an answer is given again before the database is asked anew. */
export const DATABASE_ANSWER_KEPT_MS = 5_000;

type Outcome = { answers: true } | { answers: false; err?: Error };

/**
 * Whether the database answers a query right now. Anyone may ask, as often as
 * they like, so the database is asked at most once every
 * DATABASE_ANSWER_KEPT_MS, with one query at a time: a query that hangs is
 * waited for again rather than joined by a second one, so this never takes
 * more than one of the pool's connections. See docs/alerting.md §6.
 */
@Injectable()
export class DatabaseHealthService {
  private query?: Promise<Outcome>;
  private check?: Promise<boolean>;
  private latest?: { answers: boolean; at: number };

  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: PinoLogger,
  ) {
    this.logger.setContext(DatabaseHealthService.name);
  }

  async isAnswering(): Promise<boolean> {
    if (this.latest && Date.now() - this.latest.at < DATABASE_ANSWER_KEPT_MS) return this.latest.answers;

    this.check ??= this.ask().finally(() => (this.check = undefined));
    return this.check;
  }

  private async ask(): Promise<boolean> {
    this.query ??= this.prisma.$queryRaw`SELECT 1`
      .then(
        (): Outcome => ({ answers: true }),
        (error: unknown): Outcome => ({ answers: false, err: error as Error }),
      )
      .finally(() => (this.query = undefined));

    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<Outcome>((resolve) => {
      timer = setTimeout(() => resolve({ answers: false }), DATABASE_CHECK_TIMEOUT_MS);
    });
    const outcome = await Promise.race([this.query, timeout]);
    clearTimeout(timer);

    this.logChange(outcome);
    this.latest = { answers: outcome.answers, at: Date.now() };
    return outcome.answers;
  }

  /** One line when the database stops answering and one when it is back, not one for every check. */
  private logChange(outcome: Outcome): void {
    if (outcome.answers === (this.latest?.answers ?? true)) return;

    if (outcome.answers) {
      this.logger.info({ event: "database.check.recovered" }, "The database answers again");
    } else {
      this.logger.error(
        { event: "database.check.failed", err: outcome.err, timedOut: !outcome.err },
        "The database did not answer",
      );
    }
  }
}
