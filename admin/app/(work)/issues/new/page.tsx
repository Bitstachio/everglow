import type { Metadata } from "next";
import { listChoices } from "@/features/work/choices";
import { formatIssueKey, readIssueKey } from "@/features/work/issue-key";
import { NewIssueForm } from "@/features/work/new-issue-form";
import { TrackerDown } from "@/features/work/tracker-down";
import { requireWork } from "@/features/work/work-access";

export const metadata: Metadata = { title: "New Issue" };

const NewIssuePage = async ({ searchParams }: PageProps<"/issues/new">) => {
  const work = await requireWork();
  if (work.status === "down") return <TrackerDown reason={work.reason} path="/issues/new" />;

  const { parent } = await searchParams;
  const number = typeof parent === "string" ? readIssueKey(parent) : null;

  return (
    <NewIssueForm
      choices={await listChoices(work.actor)}
      parent={number === null ? null : formatIssueKey(number)}
      memberId={work.actor.id}
    />
  );
};

export default NewIssuePage;
