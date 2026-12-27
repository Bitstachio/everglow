"use client";

import Link from "next/link";
import { type ReactNode, useState } from "react";
import { Card } from "@/components/ui/card";
import { DetailsList } from "@/components/ui/details-list";
import { PickMenu, type PickMenuProps } from "@/components/ui/pick-menu";
import { searchIssues } from "@/features/work/actions";
import { countOf, issueHref } from "@/features/work/describe-issue";
import type { Relation } from "@/features/work/find-to-link";
import { useIssueEditor } from "@/features/work/issue-editor";
import { joinKeys, readKeys } from "@/features/work/issue-form";
import { IssueKey, StatusBadge } from "@/features/work/issue-marks";
import { linkOption, unfitOption } from "@/features/work/issue-options";
import type { IssueLink } from "@/features/work/issue-shape";
import { Empty, type SimpleValue, toggle, useIssueValues } from "@/features/work/use-issue-values";

/** The whole value is what someone presses. It reaches a little past the text, so that the text stays in line. */
const Value = (props: Omit<PickMenuProps, "className">) => (
  <PickMenu
    {...props}
    className="-mx-2 flex min-h-9 w-[calc(100%+1rem)] cursor-pointer items-center rounded-control px-2 py-1 text-left -outline-offset-2 hover:bg-gray-100 pointer-coarse:min-h-11 [&:has(+:popover-open)]:bg-gray-100"
  />
);

const Links = ({ issues, withKey = false }: { issues: IssueLink[]; withKey?: boolean }) => (
  <ul className="flex flex-col gap-2.5 pt-0.5 pb-2">
    {issues.map(({ key, title, status }) => (
      <li key={key} className="flex flex-col items-start gap-1">
        <Link href={issueHref(key)} prefetch={false} className="hover:underline">
          {withKey && <IssueKey>{key}</IssueKey>} {title}
        </Link>
        <StatusBadge status={status} />
      </li>
    ))}
  </ul>
);

type IssueDetailsCardProps = {
  /** Who made it, which never changes. */
  createdBy: ReactNode;
};

/** Each value is a button that shows what else it could be. What is picked is saved at once. */
export const IssueDetailsCard = ({ createdBy }: IssueDetailsCardProps) => {
  const { issue, form, look, pick } = useIssueEditor();
  const { values } = useIssueValues();
  // The names of issues that were found here and aren't saved yet.
  const [found, setFound] = useState<IssueLink[]>([]);
  const known = [...issue.names.blockedBy, ...(issue.names.parent ? [issue.names.parent] : []), ...found];
  const linksOf = (keys: string[]) => keys.flatMap((key) => known.find((link) => link.key === key) ?? []);
  const blockerKeys = readKeys(form.blockedBy);
  const blockers = linksOf(blockerKeys);
  const parent = linksOf([form.parent])[0];

  const findAs = (relation: Relation) => async (text: string) => {
    const answer = await searchIssues(issue.key, relation, text);
    if (!answer) return null;
    const { issues, unfit } = answer;
    setFound((earlier) => [...issues, ...earlier]);
    const options = issues.map(linkOption);
    return unfit ? [unfitOption(unfit), ...options] : options;
  };

  const simple = (label: string, name: SimpleValue) => ({ label, value: <Value {...values[name]} /> });
  const details = [
    simple("Status", "status"),
    simple("Priority", "priority"),
    simple("Assignee", "assignee"),
    simple("Project", "project"),
    simple("Type", "type"),
    simple("Area", "area"),
    simple("Labels", "labels"),
    {
      label: "Part Of",
      value: (
        <>
          <Value
            label="Part Of"
            value={form.parent || "Set Parent"}
            options={[{ value: "", label: "Nothing" }, ...(parent ? [linkOption(parent)] : [])]}
            chosen={[form.parent]}
            onOpening={() => look("parent")}
            onPick={(key) => void pick("parent", () => key)}
            find={findAs("parent")}
            hint="Search by Key or Title"
          >
            {form.parent ? <IssueKey>{form.parent}</IssueKey> : <Empty>Set Parent</Empty>}
          </Value>
          {parent && <Links issues={[parent]} />}
        </>
      ),
    },
    {
      label: "Blocked By",
      value: (
        <>
          <Value
            label="Blocked By"
            value={blockerKeys.length ? `${countOf(blockerKeys.length, "issue")}, ${form.blockedBy}` : "Add Blocker"}
            options={blockers.map(linkOption)}
            chosen={blockerKeys}
            isMultiple
            onOpening={() => look("blockedBy")}
            onPick={(key) => void pick("blockedBy", (seen) => joinKeys(toggle(readKeys(seen), key)))}
            find={findAs("blocker")}
            hint="Search by Key or Title"
          >
            {/* Not the issues themselves: they are links, and the button has to stay in its place while some are added. */}
            {blockerKeys.length ? countOf(blockerKeys.length, "issue") : <Empty>Add Blocker</Empty>}
          </Value>
          {blockers.length > 0 && <Links issues={blockers} withKey />}
        </>
      ),
    },
    {
      label: "Created By",
      value: <div className="flex min-h-9 items-center pointer-coarse:min-h-11">{createdBy}</div>,
    },
  ];

  return (
    <Card title="Details">
      <DetailsList asRows details={details} />
    </Card>
  );
};
