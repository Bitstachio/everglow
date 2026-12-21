-- The unique index on ("eventId", "accessLevel") starts with the same column,
-- so it already serves every lookup by event and the foreign key's cascade.
-- CONCURRENTLY, so reads and writes of "EventInvite" go on meanwhile. Running
-- code is not affected: the planner uses the other index.

-- DropIndex
DROP INDEX CONCURRENTLY "EventInvite_eventId_idx";
