import { Client, type ClientConfig, DatabaseError } from "pg";

type Query = (...args: unknown[]) => unknown;

const NOTHING = { rows: [], fields: [], rowCount: 0 };

/**
 * A database connection that is never used again once a query on it got no
 * answer. After a failed transaction, Prisma's adapter hands its connection
 * back to the pool as a healthy one. If the ROLLBACK got no answer either, the
 * transaction may still be open, and what the next request writes would become
 * part of it and be lost. Closing the connection makes Postgres undo the
 * transaction, and the pool opens a new one.
 *
 * For the same reason a ROLLBACK that can't be sent counts as done. Prisma
 * also sends one when a transaction runs out of time, where nothing handles
 * a failure: it would stop the whole process.
 */
export class DatabaseClient extends Client {
  constructor(config?: ClientConfig) {
    super(config);
    const send = this.query.bind(this) as Query;
    const query: Query = (...args) => {
      const sent = send(...args);
      // Without a promise the pool itself sent the query, and it drops the connection on any error.
      return sent instanceof Promise ? sent.catch((error: unknown) => this.giveUp(error, args[0])) : sent;
    };
    this.query = query as typeof this.query;
  }

  private giveUp(error: unknown, query: unknown): typeof NOTHING {
    // An error that Postgres sent is an answer: the connection works.
    if (error instanceof DatabaseError) throw error;
    void this.end().catch(() => undefined);
    if ((query as { text?: string }).text === "ROLLBACK") return NOTHING;
    throw error;
  }
}
