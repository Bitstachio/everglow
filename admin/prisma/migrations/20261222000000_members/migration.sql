-- CreateEnum
CREATE TYPE "MemberKind" AS ENUM ('PERSON', 'AGENT');

-- CreateEnum
CREATE TYPE "MemberAccess" AS ENUM ('WHOLE_DASHBOARD', 'WORK_ONLY');

-- CreateTable
CREATE TABLE "Member" (
    "id" UUID NOT NULL,
    "kind" "MemberKind" NOT NULL,
    "name" TEXT NOT NULL,
    "handle" TEXT NOT NULL,
    "access" "MemberAccess",
    "authSubject" TEXT,
    "deactivatedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Member_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Member_handle_key" ON "Member"("handle");

-- CreateIndex
CREATE UNIQUE INDEX "Member_authSubject_key" ON "Member"("authSubject");

-- Prisma can't describe checks, so they live only here.
ALTER TABLE "Member"
    ADD CONSTRAINT "Member_handle_check" CHECK ("handle" ~ '^[a-z0-9_]([a-z0-9._-]*[a-z0-9_])?$'),
    -- Every person has an access level. An agent has none of its own: it acts for a person.
    ADD CONSTRAINT "Member_access_check" CHECK (("kind" = 'PERSON') = ("access" IS NOT NULL)),
    ADD CONSTRAINT "Member_authSubject_check" CHECK ("kind" = 'PERSON' OR "authSubject" IS NULL);
