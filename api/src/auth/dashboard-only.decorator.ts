import { SetMetadata } from "@nestjs/common";

export const DASHBOARD_ONLY_KEY = "dashboardOnly";

/**
 * Makes JwtAuthGuard take the admin dashboard's tokens on this controller, and
 * refuse the phone app's. Every controller under `/admin` carries it, and no
 * other: a route without it takes only the phone app's tokens. The route
 * contract suite fails when either is wrong (docs/authentication.md §2.2).
 *
 * While AUTH0_ADMIN_CLIENT_ID is not set there are no dashboard tokens, and
 * these routes take the phone app's like every other.
 */
export const DashboardOnly = (): ClassDecorator => SetMetadata(DASHBOARD_ONLY_KEY, true);
