import { defineConfig } from "@hey-api/openapi-ts";

/** The Everglow commit whose spec the client follows. To update: change it, run `pnpm api:generate`, commit both. */
const SPEC_COMMIT = "f0502a868bf26c82f362b23e18fdae99953853fe";

/** Only the routes the dashboard calls. Add one in the change that first uses it. */
const routes = [
  "GET /api/v2/admin/me",
  "GET /api/v2/admin/audit-log",
  "GET /api/v2/admin/users",
  "GET /api/v2/admin/users/{userId}",
  "GET /api/v2/admin/users/{userId}/events",
  "GET /api/v2/admin/events",
  "GET /api/v2/admin/events/{eventId}",
  "GET /api/v2/admin/events/{eventId}/members",
  "GET /api/v2/admin/metrics/overview",
  "GET /api/v2/admin/metrics/growth",
  "GET /api/v2/admin/metrics/events",
  "GET /api/v2/admin/metrics/plans",
  "GET /api/v2/admin/metrics/safety",
  "GET /api/v2/admin/metrics/app-health",
  "GET /api/v2/admin/reports",
  "GET /api/v2/admin/reports/{reportId}",
  "GET /api/v2/admin/reports/{reportId}/evidence",
  "PATCH /api/v2/admin/reports/{reportId}",
  "PUT /api/v2/admin/reports/{reportId}/hold",
  "DELETE /api/v2/admin/reports/{reportId}/hold",
  "PUT /api/v2/admin/reports/{reportId}/authority-report",
  "PATCH /api/v2/admin/events/{eventId}",
  "DELETE /api/v2/admin/events/{eventId}/cover",
  "POST /api/v2/admin/events/{eventId}/suspend",
  "POST /api/v2/admin/events/{eventId}/restore",
  "POST /api/v2/admin/events/{eventId}/lift-review",
  "POST /api/v2/admin/users/{userId}/suspend",
  "POST /api/v2/admin/users/{userId}/unsuspend",
  "DELETE /api/v2/admin/users/{userId}",
];

export default defineConfig({
  input: `https://raw.githubusercontent.com/Bitstachio/everglow/${SPEC_COMMIT}/api/openapi/openapi.json`,
  output: "lib/api/generated",
  parser: { filters: { operations: { include: routes } } },
  // Types and checks only. Sending requests stays in lib/api/client.ts, which keeps the token on the server.
  plugins: ["@hey-api/typescript", { name: "zod", requests: false, responses: false }],
});
