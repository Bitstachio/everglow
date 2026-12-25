-- What the dashboard never writes, the database now refuses from scripts and imports too. docs/work-model.md lists the
-- rules, and those that only the code holds.
--
-- If rows that are there already break one, this stops with a list of them and changes nothing.

CREATE FUNCTION "isClosed"("status" "IssueStatus") RETURNS boolean
    LANGUAGE sql IMMUTABLE
    RETURN "status" IN ('DONE', 'CANCELED', 'DUPLICATE');

-- An issue waits for its sub-issues and for what blocks it. This starts at one issue and goes on step by step, so it reads
-- only what that one waits for. As one recursive query it took a tenth of a second, because Postgres can't guess how far
-- it goes.
CREATE FUNCTION "waitsForItself"("start" uuid) RETURNS boolean
    LANGUAGE plpgsql STABLE
AS $$
DECLARE
    "seen" uuid[] := '{}';
    "next" uuid[] := ARRAY["start"];
BEGIN
    LOOP
        SELECT array_agg(DISTINCT "id") INTO "next" FROM (
            SELECT "id" FROM "Issue" WHERE "parentId" = ANY ("next")
            UNION ALL
            SELECT "blockedById" FROM "IssueBlock" WHERE "issueId" = ANY ("next")
        ) AS "found"
        WHERE "id" <> ALL ("seen");

        IF "next" IS NULL THEN RETURN false; END IF;
        IF "start" = ANY ("next") THEN RETURN true; END IF;
        "seen" := "seen" || "next";
    END LOOP;
END $$;

-- Only for the message below.
CREATE FUNCTION "listRows"("rows" text[]) RETURNS text
    LANGUAGE sql IMMUTABLE
    RETURN array_to_string("rows"[1:20], ', ')
        || CASE WHEN cardinality("rows") > 20 THEN format(' and %s more', cardinality("rows") - 20) ELSE '' END;

DO $$
DECLARE
    "rule" record;
    "rows" text;
    "inTheWay" text := '';
BEGIN
    -- Each rule here is one that a single row can break. It is looked for first and added after that.
    FOR "rule" IN SELECT * FROM (VALUES
        ('Issue', 'Issue_number_check', '"number" > 0'),
        ('Issue', 'Issue_version_check', '"version" > 0'),
        -- Issue_title_check already asks for a character that shows, and leaves older titles alone. So does this.
        ('Issue', 'Issue_title_length_check', 'char_length("title") <= 200'),
        ('Issue', 'Issue_description_length_check', 'char_length("description") <= 50000'),
        ('Comment', 'Comment_version_check', '"version" > 0'),
        ('Comment', 'Comment_body_length_check', 'char_length("body") <= 20000'),
        -- A deleted comment has no text left, and any other has some.
        ('Comment', 'Comment_body_check', $check$("deletedAt" IS NOT NULL) = (btrim("body", E' \t\n\r\f\v') = '')$check$)
    ) AS "rules" ("table", "name", "check")
    LOOP
        EXECUTE format(
            'SELECT "listRows"(array_agg(%s)) FROM %I WHERE NOT (%s)',
            CASE "rule"."table" WHEN 'Issue' THEN $key$'EV-' || "number"$key$ ELSE $key$"id"::text$key$ END,
            "rule"."table",
            "rule"."check"
        ) INTO "rows";
        IF "rows" IS NOT NULL THEN
            "inTheWay" := "inTheWay" || format(E'\n%s: %s', "rule"."name", "rows");
        ELSE
            EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I CHECK (%s)', "rule"."table", "rule"."name", "rule"."check");
        END IF;
    END LOOP;

    -- These look at other rows too, so the triggers below hold them.
    FOR "rule" IN
        SELECT "name", "listRows"(array_agg("row")) AS "rows" FROM (
            SELECT 'Open under a closed parent' AS "name", 'EV-' || "Issue"."number" AS "row"
            FROM "Issue" JOIN "Issue" AS "parent" ON "parent"."id" = "Issue"."parentId"
            WHERE "isClosed"("parent"."status") AND NOT "isClosed"("Issue"."status")
            UNION ALL
            SELECT 'Waits for itself', 'EV-' || "number" FROM "Issue" WHERE "waitsForItself"("id")
            UNION ALL
            SELECT 'Not an agent for a person, in ' || "made"."table", "made"."id"::text
            FROM (
                SELECT 'Issue' AS "table", "id", "createdById" AS "makerId", "createdForId" AS "personId" FROM "Issue"
                UNION ALL SELECT 'Comment', "id", "authorId", "actingForId" FROM "Comment"
                UNION ALL SELECT 'Activity', "id", "actorId", "actingForId" FROM "Activity"
                UNION ALL SELECT 'AgentConnection', "id", "agentId", "personId" FROM "AgentConnection"
            ) AS "made"
            JOIN "Member" AS "maker" ON "maker"."id" = "made"."makerId"
            LEFT JOIN "Member" AS "person" ON "person"."id" = "made"."personId"
            WHERE ("maker"."kind" = 'AGENT') <> ("person"."id" IS NOT NULL) OR "person"."kind" <> 'PERSON'
        ) AS "found"
        GROUP BY "name"
    LOOP
        "inTheWay" := "inTheWay" || format(E'\n%s: %s', "rule"."name", "rule"."rows");
    END LOOP;

    IF "inTheWay" <> '' THEN
        RAISE EXCEPTION 'Some rows break the new rules, so nothing was changed. Put them right and run this again.%', "inTheWay";
    END IF;
END $$;

DROP FUNCTION "listRows"(text[]);

-- Whoever makes something is a person, or an agent for a person. On AgentConnection, where the person can't be empty,
-- this also means that the agent is one.
CREATE FUNCTION "checkMaker"() RETURNS trigger
    LANGUAGE plpgsql
AS $$
DECLARE
    "makerId" uuid;
    "personId" uuid;
    "makerKind" "MemberKind";
    "personKind" "MemberKind";
BEGIN
    CASE TG_TABLE_NAME
        WHEN 'Issue' THEN "makerId" := NEW."createdById"; "personId" := NEW."createdForId";
        WHEN 'Comment' THEN "makerId" := NEW."authorId"; "personId" := NEW."actingForId";
        WHEN 'Activity' THEN "makerId" := NEW."actorId"; "personId" := NEW."actingForId";
        WHEN 'AgentConnection' THEN "makerId" := NEW."agentId"; "personId" := NEW."personId";
    END CASE;
    SELECT "kind" INTO "makerKind" FROM "Member" WHERE "id" = "makerId";
    IF "personId" IS NOT NULL THEN
        SELECT "kind" INTO "personKind" FROM "Member" WHERE "id" = "personId";
    END IF;
    -- A member who isn't there is refused by the foreign key.
    IF ("makerKind" = 'AGENT') <> ("personId" IS NOT NULL) OR "personKind" <> 'PERSON' THEN
        RAISE EXCEPTION 'Only an agent acts for someone, always, and only for a person (%)', TG_NAME
            USING ERRCODE = 'check_violation', TABLE = TG_TABLE_NAME, CONSTRAINT = TG_NAME;
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER "Issue_maker_check" BEFORE INSERT OR UPDATE OF "createdById", "createdForId" ON "Issue"
    FOR EACH ROW EXECUTE FUNCTION "checkMaker"();
CREATE TRIGGER "Comment_maker_check" BEFORE INSERT OR UPDATE OF "authorId", "actingForId" ON "Comment"
    FOR EACH ROW EXECUTE FUNCTION "checkMaker"();
CREATE TRIGGER "Activity_maker_check" BEFORE INSERT OR UPDATE OF "actorId", "actingForId" ON "Activity"
    FOR EACH ROW EXECUTE FUNCTION "checkMaker"();
CREATE TRIGGER "AgentConnection_maker_check" BEFORE INSERT OR UPDATE OF "agentId", "personId" ON "AgentConnection"
    FOR EACH ROW EXECUTE FUNCTION "checkMaker"();

-- Otherwise a person with a hundred issues could become an agent that acted for nobody.
CREATE FUNCTION "refuseKindChange"() RETURNS trigger
    LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'A person stays a person and an agent an agent (%)', TG_NAME
        USING ERRCODE = 'check_violation', TABLE = TG_TABLE_NAME, CONSTRAINT = TG_NAME;
END $$;

CREATE TRIGGER "Member_kind_check" BEFORE UPDATE OF "kind" ON "Member"
    FOR EACH ROW WHEN (OLD."kind" <> NEW."kind") EXECUTE FUNCTION "refuseKindChange"();

-- Checked when the transaction ends, so that a script may write its issues in any order. The dashboard has checked by
-- then and says it in better words. It takes no lock: see "One at a time" in docs/work-model.md.
CREATE FUNCTION "refuseLoop"() RETURNS trigger
    LANGUAGE plpgsql
AS $$
DECLARE
    "changedId" uuid;
BEGIN
    IF TG_TABLE_NAME = 'IssueBlock' THEN "changedId" := NEW."issueId"; ELSE "changedId" := NEW."id"; END IF;
    IF "waitsForItself"("changedId") THEN
        RAISE EXCEPTION 'EV-% would wait for itself (%)', (SELECT "number" FROM "Issue" WHERE "id" = "changedId"), TG_NAME
            USING ERRCODE = 'check_violation', TABLE = TG_TABLE_NAME, CONSTRAINT = TG_NAME;
    END IF;
    RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER "Issue_new_loop_check" AFTER INSERT ON "Issue"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW WHEN (NEW."parentId" IS NOT NULL) EXECUTE FUNCTION "refuseLoop"();
CREATE CONSTRAINT TRIGGER "Issue_loop_check" AFTER UPDATE OF "parentId" ON "Issue"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW WHEN (NEW."parentId" IS NOT NULL AND OLD."parentId" IS DISTINCT FROM NEW."parentId")
    EXECUTE FUNCTION "refuseLoop"();
CREATE CONSTRAINT TRIGGER "IssueBlock_loop_check" AFTER INSERT OR UPDATE ON "IssueBlock"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION "refuseLoop"();

CREATE FUNCTION "refuseOpenUnderClosed"() RETURNS trigger
    LANGUAGE plpgsql
AS $$
DECLARE
    -- NEW is the row as it was at that moment. This is about how it is at the end.
    "changed" "Issue"%ROWTYPE;
BEGIN
    SELECT * INTO "changed" FROM "Issue" WHERE "id" = NEW."id";
    IF "isClosed"("changed"."status") THEN
        IF EXISTS (SELECT 1 FROM "Issue" WHERE "parentId" = "changed"."id" AND NOT "isClosed"("status")) THEN
            RAISE EXCEPTION 'EV-% is closed and has an open sub-issue (%)', "changed"."number", TG_NAME
                USING ERRCODE = 'check_violation', TABLE = TG_TABLE_NAME, CONSTRAINT = TG_NAME;
        END IF;
    ELSIF EXISTS (SELECT 1 FROM "Issue" WHERE "id" = "changed"."parentId" AND "isClosed"("status")) THEN
        RAISE EXCEPTION 'EV-% is open and part of a closed issue (%)', "changed"."number", TG_NAME
            USING ERRCODE = 'check_violation', TABLE = TG_TABLE_NAME, CONSTRAINT = TG_NAME;
    END IF;
    RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER "Issue_new_parent_check" AFTER INSERT ON "Issue"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW WHEN (NEW."parentId" IS NOT NULL) EXECUTE FUNCTION "refuseOpenUnderClosed"();
CREATE CONSTRAINT TRIGGER "Issue_parent_check" AFTER UPDATE OF "parentId", "status" ON "Issue"
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW WHEN (OLD."parentId" IS DISTINCT FROM NEW."parentId" OR OLD."status" <> NEW."status")
    EXECUTE FUNCTION "refuseOpenUnderClosed"();
