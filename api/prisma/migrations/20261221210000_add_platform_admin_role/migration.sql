-- The platform's second role (docs/moderation.md §8). Changes only the type, so
-- it takes no lock on "User" and rewrites no row.
--
-- On its own migration, with nothing that uses the value: Postgres does not
-- allow a new enum value to be used in the same transaction that adds it. No
-- account gets the role here; it is granted by hand, like MODERATOR.
ALTER TYPE "PlatformRole" ADD VALUE 'ADMIN';
