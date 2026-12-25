import "server-only";
import { PrismaPg } from "@prisma/adapter-pg";

type Adapter = Awaited<ReturnType<PrismaPg["connect"]>>;
type Transaction = Awaited<ReturnType<Adapter["startTransaction"]>>;
type Pool = ReturnType<Adapter["underlyingDriver"]>;
type OnConnection = Parameters<Pool["connect"]>[0];
type Connection = NonNullable<Parameters<OnConnection>[1]>;

/** Sends a transaction's next query only once the one before it is answered. */
const oneAtATime = (transaction: Transaction): Transaction => {
  let last: Promise<unknown> = Promise.resolve();
  const inLine =
    <Query, Answer>(send: (query: Query) => Promise<Answer>) =>
    (query: Query) => {
      const answer = last.then(() => send(query));
      last = answer.catch(() => {});
      return answer;
    };

  transaction.queryRaw = inLine(transaction.queryRaw.bind(transaction));
  transaction.executeRaw = inLine(transaction.executeRaw.bind(transaction));
  return transaction;
};

/**
 * Never lends out a connection that was idle for longer than the pool keeps one. The pool closes those with a timer, but
 * no timer runs while Vercel has a quiet server paused, and by the end of the pause the database may have hung up. The
 * next query would fail, or wait for an answer that never comes. Here nothing was sent yet, so this is safe before a
 * save too. Trying a failed query again wouldn't be: it may have been saved.
 */
const lendOnlyFresh = (pool: Pool) => {
  const longest = pool.options.idleTimeoutMillis || Infinity;
  const idleSince = new WeakMap<Connection, number>();
  pool.on("release", (_error, connection) => idleSince.set(connection, Date.now()));

  const lend = pool.connect.bind(pool) as () => Promise<Connection>;
  const lendFresh = async () => {
    for (;;) {
      const connection = await lend();
      const since = idleSince.get(connection);
      if (since === undefined || Date.now() - since <= longest) return connection;
      connection.release(true);
    }
  };

  // pool.query() asks with a callback, a transaction with a promise.
  pool.connect = ((done?: OnConnection) => {
    const fresh = lendFresh();
    if (!done) return fresh;
    fresh.then(
      (connection) => done(undefined, connection, connection.release),
      (error: Error) => done(error, undefined, () => {}),
    );
  }) as Pool["connect"];
};

/**
 * Closes a transaction's connection once a query on it got no answer. Prisma gives it back to the pool as a healthy one
 * whatever happened, and the transaction may still be open on it: what the next person saves would become part of that
 * and be lost. When the connection closes, Postgres undoes what wasn't saved.
 */
const closeWhenSilent = (pool: Pool) => {
  pool.on("connect", (connection) => {
    const send = connection.query.bind(connection) as (...query: unknown[]) => unknown;
    const giveUp = (error: Error) => {
      // Only an error from Postgres has a severity. It is an answer, so the connection works.
      if (!("severity" in error)) void connection.end();
      throw error;
    };
    connection.query = ((...query: unknown[]) => {
      const answer = send(...query);
      // Without a promise the pool itself is asking, and it closes the connection after any error.
      return answer instanceof Promise ? answer.catch(giveUp) : answer;
    }) as Connection["query"];
  });
};

/**
 * Prisma's adapter for Postgres, with three changes.
 *
 * The queries of a transaction go one after the other. Prisma loads several relations of a record together, but a
 * transaction has one connection and pg 9 will refuse a second query on it. Until now pg lined them up itself, so this
 * makes nothing slower. Remove it once Prisma does this.
 *
 * A server that was paused between two requests doesn't use connections that died meanwhile.
 *
 * And a connection that stopped answering is closed, never used for the next request.
 */
export const createPostgresAdapter = (...options: ConstructorParameters<typeof PrismaPg>) => {
  const factory = new PrismaPg(...options);
  const connect = factory.connect.bind(factory);

  factory.connect = async () => {
    const adapter = await connect();
    const pool = adapter.underlyingDriver();
    lendOnlyFresh(pool);
    closeWhenSilent(pool);

    const start = adapter.startTransaction.bind(adapter);
    adapter.startTransaction = async (isolationLevel) => oneAtATime(await start(isolationLevel));
    return adapter;
  };
  return factory;
};
