import type { Request } from "express";

/** What JwtAuthGuard tells JwtStrategy about the route, which passport doesn't pass on. */
export type RequestToAuthenticate = Request & {
  /** The route is marked @DashboardOnly(). */
  dashboardOnly?: boolean;
};

/** Who a request comes from: a user of the app, or on a @DashboardOnly() route a staff member. */
export type AuthenticatedUser = {
  /** Their User row's id, or their Staff row's. */
  id: string;
  sub: string;
  /** Suspended by the platform: only routes marked @AllowSuspended() let them through. */
  suspended?: boolean;
  /** Its deletion has started: only routes marked @AllowDeletionInProgress() let it through. */
  deletionInProgress?: boolean;
};
