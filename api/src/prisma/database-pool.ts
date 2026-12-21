import type { PrismaPg } from "@prisma/adapter-pg";
import { DatabaseClient } from "./database-client";
import { DATABASE_CONNECT_TIMEOUT_MS, DATABASE_QUERY_TIMEOUT_MS } from "./database-pool.constants";

/**
 * Settings of every connection pool in the API. The query limit is kept on
 * this side, not set as `statement_timeout`: behind Neon's pooler, requests
 * share database sessions, and a setting made in one carries over to others.
 */
export const databasePool = (connectionString: string) =>
  ({
    connectionString,
    Client: DatabaseClient,
    max: 10,
    connectionTimeoutMillis: DATABASE_CONNECT_TIMEOUT_MS,
    query_timeout: DATABASE_QUERY_TIMEOUT_MS,
  }) satisfies ConstructorParameters<typeof PrismaPg>[0];
