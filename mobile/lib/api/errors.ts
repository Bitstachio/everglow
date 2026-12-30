import i18n from "@/i18n/instance";
import { messageForApiErrorCode } from "@/lib/api/error-messages";
import { onlineManager } from "@tanstack/react-query";

type ApiErrorShape = {
  response?: {
    status?: number;
    data?: { message?: string | string[]; error?: string; code?: string };
    headers?: Record<string, unknown>;
  };
  request?: unknown;
  message?: string;
};

export type ApiError = Error & {
  status?: number;
  code?: string;
  retryAfterSeconds?: number;
};

const headerValue = (headers: Record<string, unknown> | undefined, name: string): string | undefined => {
  if (!headers) return undefined;
  const direct = headers[name] ?? headers[name.toLowerCase()];
  if (typeof direct === "string") return direct;
  if (Array.isArray(direct) && typeof direct[0] === "string") return direct[0];
  return undefined;
};

const parseRetryAfterSeconds = (headers: Record<string, unknown> | undefined): number | undefined => {
  const raw = headerValue(headers, "retry-after");
  if (raw == null) return undefined;
  const seconds = Number.parseInt(raw, 10);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : undefined;
};

const clientSafeError = (): string => i18n.t("error.generic", { ns: "common" });
/** No answer: "you're offline" only when the phone has no network, else Everglow can't be reached. */
const connectionError = (): string =>
  i18n.t(onlineManager.isOnline() ? "error.unreachable" : "error.offline", { ns: "common" });
const unexpectedError = (): string => i18n.t("error.unexpected", { ns: "common" });

const messageForHttpFailure = (status: number, code: string | undefined): string =>
  status >= 500 ? clientSafeError() : (messageForApiErrorCode(code) ?? clientSafeError());

/** Transport/API failure with optional status, machine code, and Retry-After. */
export const createApiError = (
  message: string,
  options?: { status?: number; code?: string; retryAfterSeconds?: number; cause?: unknown },
): ApiError => {
  const error = new Error(message, options?.cause !== undefined ? { cause: options.cause } : undefined) as ApiError;
  error.name = "ApiError";
  error.status = options?.status;
  error.code = options?.code;
  error.retryAfterSeconds = options?.retryAfterSeconds;
  return error;
};

/**
 * A request that never left the phone because there is no network, shaped
 * like an axios failure with a request and no response, so
 * `isConnectionError` reads it the same way.
 */
export const createConnectionError = (cause: unknown): ApiError =>
  createApiError(connectionError(), { cause: { request: true, neverSent: true, reason: cause } });

/**
 * A request that never left the phone because the login couldn't be renewed: the
 * phone is online, and Auth0 gave no usable answer. Retried like a lost
 * connection, with words that don't blame the network.
 */
export const createSignInCheckError = (cause: unknown): ApiError =>
  createApiError(i18n.t("error.signInCheck", { ns: "common" }), {
    cause: { request: true, neverSent: true, signInCheck: true, reason: cause },
  });

/** True for `createSignInCheckError`: say so instead of "you're offline". */
export const isSignInCheckError = (error: unknown): boolean =>
  isApiError(error) && (error.cause as { signInCheck?: boolean } | undefined)?.signInCheck === true;

export const isApiError = (error: unknown): error is ApiError => error instanceof Error && error.name === "ApiError";

export const getErrorCode = (error: unknown): string | undefined => (isApiError(error) ? error.code : undefined);

const UNREACHABLE_STATUSES = new Set([502, 503, 504]);

/**
 * True when the API couldn't be reached at all: no network, a login that
 * couldn't be renewed, a request that got no response, or a gateway saying the
 * API is down (502, 503, 504).
 * Callers show "can't connect" with a retry instead of an error message.
 */
export const isConnectionError = (error: unknown): boolean => {
  if (!isApiError(error)) return false;
  if (error.status != null) return UNREACHABLE_STATUSES.has(error.status);
  const cause = error.cause as { request?: unknown; response?: unknown } | undefined;
  return Boolean(cause?.request) && !cause?.response;
};

/**
 * Whether a change that failed may have been made all the same: nobody
 * answered, and the request may have left the phone. It surely didn't when the
 * client never sent it: offline, or without a login (`axios-instance.ts`).
 */
export const mayHaveReachedApi = (error: unknown): boolean => {
  if (!isConnectionError(error)) return false;
  const { status, cause } = error as ApiError & { cause?: { neverSent?: boolean } };
  return status != null || !cause?.neverSent;
};

/** `isConnectionError`, without a login that can't be checked, which has its own words. Picks the words, not what to do. */
export const isUnreachableError = (error: unknown): boolean => isConnectionError(error) && !isSignInCheckError(error);

/** True when the API gave no answer within the client's time limit (`lib/api/axios-instance.ts`). */
export const isTimeoutError = (error: unknown): boolean =>
  isApiError(error) && (error.cause as { code?: string } | undefined)?.code === "ECONNABORTED";

/**
 * Maps transport failures into Error instances. UI copy comes from `code` via
 * i18n (`errors` namespace) — Nest response bodies are never shown (they often
 * include ids and internal detail). Status, `code`, and `Retry-After` are
 * preserved on ApiError so callers can branch.
 */
export const toApiError = (error: unknown): ApiError => {
  const err = error as ApiErrorShape;

  if (err.response) {
    const status = err.response.status ?? 0;
    const code = typeof err.response.data?.code === "string" ? err.response.data.code : undefined;
    const retryAfterSeconds = parseRetryAfterSeconds(err.response.headers);
    const message = messageForHttpFailure(status, code);
    return createApiError(message, { status, code, retryAfterSeconds, cause: error });
  }

  if (err.request) {
    return createApiError(connectionError(), { cause: error });
  }

  if (isApiError(error)) {
    return error;
  }

  if (error instanceof Error) {
    return createApiError(error.message, { cause: error });
  }

  return createApiError(err.message || unexpectedError(), { cause: error });
};

/**
 * Display string for an error. Known 4xx codes resolve through i18n at read
 * time so a locale change is reflected without recreating the error, and so is
 * whether the phone has a network. Any other 5xx stays on the generic string
 * even when the body includes a catalog code.
 */
export const getErrorMessage = (error: unknown, fallback?: string): string => {
  const resolvedFallback = fallback ?? unexpectedError();
  if (!isApiError(error)) return resolvedFallback;
  if (isUnreachableError(error)) return connectionError();
  if (error.status != null && error.status >= 500) return clientSafeError();

  const fromCode = messageForApiErrorCode(error.code);
  if (fromCode != null) return fromCode;

  return error.message || resolvedFallback;
};
