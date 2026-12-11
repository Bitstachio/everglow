import { AuthenticatedUser } from "src/auth/auth.types";
import { TEST_ACCESS_TOKEN, TEST_PROVIDER_SUB, TEST_USER_ID } from "./users.fixtures";

export const TEST_OTHER_USER_ID = "55555555-5555-5555-5555-555555555555";
export const TEST_OTHER_PROVIDER_SUB = "auth0|e2e-other-user";
export const TEST_OTHER_ACCESS_TOKEN = "e2e-other-user-token";

export const TEST_TARGET_USER_ID = "44444444-4444-4444-4444-444444444444";
export const TEST_TARGET_PROVIDER_SUB = "auth0|e2e-target-user";
export const TEST_TARGET_ACCESS_TOKEN = "e2e-target-user-token";

export const TEST_APPLE_USER_ID = "66666666-6666-6666-6666-666666666666";
export const TEST_APPLE_PROVIDER_SUB = "apple|001.e2e-apple-user";
export const TEST_APPLE_ACCESS_TOKEN = "e2e-apple-user-token";

/**
 * The primary test user (TEST_USER_ID) in another account state, as JwtStrategy
 * would resolve it from the user row. TestJwtAuthGuard refuses these the way
 * production does, so stub the row to match (`suspendedAt`, `deletionStartedAt`)
 * when the handler reads it.
 */
export const TEST_SUSPENDED_ACCESS_TOKEN = "e2e-suspended-user-token";
export const TEST_DELETING_ACCESS_TOKEN = "e2e-deleting-user-token";
export const TEST_SUSPENDED_DELETING_ACCESS_TOKEN = "e2e-suspended-deleting-user-token";

const AUTH_USERS_BY_TOKEN: Record<string, AuthenticatedUser> = {
  [TEST_ACCESS_TOKEN]: { id: TEST_USER_ID, sub: TEST_PROVIDER_SUB },
  [TEST_SUSPENDED_ACCESS_TOKEN]: { id: TEST_USER_ID, sub: TEST_PROVIDER_SUB, suspended: true },
  [TEST_DELETING_ACCESS_TOKEN]: { id: TEST_USER_ID, sub: TEST_PROVIDER_SUB, deletionInProgress: true },
  [TEST_SUSPENDED_DELETING_ACCESS_TOKEN]: {
    id: TEST_USER_ID,
    sub: TEST_PROVIDER_SUB,
    suspended: true,
    deletionInProgress: true,
  },
  [TEST_OTHER_ACCESS_TOKEN]: { id: TEST_OTHER_USER_ID, sub: TEST_OTHER_PROVIDER_SUB },
  [TEST_TARGET_ACCESS_TOKEN]: { id: TEST_TARGET_USER_ID, sub: TEST_TARGET_PROVIDER_SUB },
  [TEST_APPLE_ACCESS_TOKEN]: { id: TEST_APPLE_USER_ID, sub: TEST_APPLE_PROVIDER_SUB },
};

export const resolveAuthenticatedUser = (token: string): AuthenticatedUser =>
  AUTH_USERS_BY_TOKEN[token] ?? AUTH_USERS_BY_TOKEN[TEST_ACCESS_TOKEN];

export const authHeader = (token = TEST_ACCESS_TOKEN) => ({
  Authorization: `Bearer ${token}`,
});
