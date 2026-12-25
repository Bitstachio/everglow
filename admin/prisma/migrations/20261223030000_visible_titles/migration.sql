-- A title that shows nothing is an empty link in every list. The dashboard refuses more of them (features/work/title.ts);
-- this is for scripts and imports. Titles that are there already aren't checked, so that this can't fail on one.
ALTER TABLE "Issue" ADD CONSTRAINT "Issue_title_check"
    CHECK ("title" ~ '[^[:space:]\u00AD\u115F\u1160\u200B-\u200F\u2028-\u202F\u205F-\u206F\u2800\u3000\u3164\uFEFF\uFFA0]') NOT VALID;
