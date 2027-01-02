import type * as PlatformTeam from "../platform-team";

/**
 * For a spec whose prisma is a mock, where a moderator's app account has the
 * moderator's own id, so nothing has to be looked up to compare the two:
 *
 *   jest.mock("../platform-team", () =>
 *     jest.requireActual<typeof PlatformTeamMock>("../testing/platform-team.mock").platformTeamMock(),
 *   );
 *
 * test/db/staff-accounts.db.spec.ts has the lookup itself.
 */
export const platformTeamMock = (): typeof PlatformTeam => ({
  ...jest.requireActual<typeof PlatformTeam>("../platform-team"),
  findAccountIdsOf: (_db, moderatorId) => Promise.resolve([moderatorId]),
});
