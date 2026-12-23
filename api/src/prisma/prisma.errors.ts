/**
 * Recognising a database failure means recognising Prisma's error *shapes*, not
 * just its codes. The same Postgres failure reaches us two different ways: raised
 * inside a transaction callback it arrives mapped, as a `PrismaClientKnownRequestError`
 * with a `P` code, but raised at `COMMIT` it is rethrown by the driver adapter
 * unmapped, carrying the raw SQLSTATE inside a nested `cause`.
 *
 * That dialect lives here, beside `PrismaService`, so no feature module has to
 * learn it. Add new predicates to this file rather than to a service.
 */

// Prisma raises P2025 when a write targets a row that does not exist.
const PRISMA_RECORD_NOT_FOUND = "P2025";

// Prisma raises P2002 when a unique / primary-key constraint is violated.
const PRISMA_UNIQUE_CONSTRAINT = "P2002";

// Prisma raises P2003 when a write points at a row that does not exist.
const PRISMA_FOREIGN_KEY_VIOLATION = "P2003";

// Prisma raises P2014 when a nested write would give a one-to-one relation a
// second row, for example a create under a parent that already has its child.
const PRISMA_REQUIRED_RELATION_VIOLATION = "P2014";

// Prisma raises P2028 when a transaction got no connection in time (maxWait) or
// ran longer than it may (timeout).
const PRISMA_TRANSACTION_TIMEOUT = "P2028";

// Prisma raises P2034 when Postgres ended a transaction to resolve a deadlock,
// or because it conflicted with another write.
const PRISMA_WRITE_CONFLICT = "P2034";

// In a raw query ($queryRaw, $executeRaw) the same failure is a P2010, which any
// refused raw query is. Only the driver adapter's error in its meta tells.
const ADAPTER_WRITE_CONFLICT = "TransactionWriteConflict";

// Wrapped errors nest a few levels deep. The bound also stops a cyclic cause
// chain from spinning forever.
const MAX_CAUSE_DEPTH = 5;

type ErrorLike = { code?: unknown; kind?: unknown; originalCode?: unknown; cause?: unknown; meta?: unknown };

/** Applies a predicate to the thrown error and each error in its cause chain. */
const someCause = (error: unknown, predicate: (candidate: ErrorLike) => boolean): boolean => {
  let current: unknown = error;
  for (let depth = 0; depth < MAX_CAUSE_DEPTH && typeof current === "object" && current !== null; depth++) {
    if (predicate(current as ErrorLike)) return true;
    current = (current as ErrorLike).cause;
  }
  return false;
};

/**
 * True when a write targeted a row that does not exist. Callers translate this
 * into their own not-found error, since only they know what the row represents.
 */
export const isRecordNotFound = (error: unknown): boolean =>
  someCause(error, ({ code }) => code === PRISMA_RECORD_NOT_FOUND);

/**
 * True when a write violated a unique or primary-key constraint. Callers often
 * re-read and continue (lost JIT race) or map to a domain conflict.
 */
export const isUniqueConstraintViolation = (error: unknown): boolean =>
  someCause(error, ({ code }) => code === PRISMA_UNIQUE_CONSTRAINT);

/**
 * True when a write pointed at a row another request deleted in the meantime,
 * such as a membership in an event that is gone. Callers find out which row it
 * was and answer as if they had read it after the delete.
 */
export const isForeignKeyViolation = (error: unknown): boolean =>
  someCause(error, ({ code }) => code === PRISMA_FOREIGN_KEY_VIOLATION);

/**
 * True when a nested write would add a second child to a one-to-one relation.
 * Prisma checks for the existing child itself before the insert, so a request
 * that loses a race to a concurrent create can see this instead of P2002.
 */
export const isRequiredRelationViolation = (error: unknown): boolean =>
  someCause(error, ({ code }) => code === PRISMA_REQUIRED_RELATION_VIOLATION);

/**
 * True when a transaction got no connection in time, or took longer than it may
 * and was rolled back. Nothing was saved, so the same request can be sent again.
 */
export const isTransactionTimeout = (error: unknown): boolean =>
  someCause(error, ({ code }) => code === PRISMA_TRANSACTION_TIMEOUT);

/**
 * True when Postgres ended a transaction because of what another one was doing
 * at the same time, such as a deadlock. Nothing was saved: run all of it again.
 */
export const isWriteConflict = (error: unknown): boolean =>
  someCause(
    error,
    ({ code, meta }) =>
      code === PRISMA_WRITE_CONFLICT ||
      someCause(
        (meta as { driverAdapterError?: unknown } | undefined)?.driverAdapterError,
        ({ kind }) => kind === ADAPTER_WRITE_CONFLICT,
      ),
  );
