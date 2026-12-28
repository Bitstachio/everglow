/**
 * Longest wait for a connection, whether for a free one in the pool or for a
 * new one. Under the 10 s after which the app gives up on a request, and long
 * enough for a hosted database that was asleep to wake.
 */
export const DATABASE_CONNECT_TIMEOUT_MS = 8_000;

/**
 * Longest wait for the answer to one query. A connection whose network path is
 * gone never answers and never closes. Without a limit it stays taken, and once
 * every connection in the pool is like that, every request waits. Past the
 * limit the query fails and its connection is replaced. Far above any query
 * the API or its jobs run.
 */
export const DATABASE_QUERY_TIMEOUT_MS = 30_000;
