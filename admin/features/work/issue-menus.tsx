import { LinkMenu } from "@/components/ui/link-menu";
import type { Actor } from "@/features/work/access";
import { type Choices, listChoices } from "@/features/work/choices";
import { priorityLabels } from "@/features/work/describe-issue";
import { issuesHref, type IssueView } from "@/features/work/issue-view";
import { firstPage } from "@/lib/list-page";

type FilterKey = "assignee" | "project" | "label" | "priority";
type Option = { value: string; label: string };

type IssueMenusProps = { view: IssueView; actor: Actor };

const toOptions = (rows: { id: string; name: string }[]): Option[] =>
  rows.map(({ id, name }) => ({ value: id, label: name }));

export const IssueMenus = ({ view, actor, choices }: IssueMenusProps & { choices: Choices }) => {
  const you = choices.members.filter(({ id }) => id === actor.id);
  const others = choices.members.filter(({ id }) => id !== actor.id);

  const menu = (key: FilterKey, name: string, options: Option[]) => {
    const link = (value: string | null, label: string) => ({
      label,
      href: issuesHref({ ...view, [key]: value, page: firstPage }),
      current: view[key] === value,
    });
    const items = [link(null, `Any ${name}`), ...options.map(({ value, label }) => link(value, label))];
    // The address may name one that is no longer on the list, such as a former teammate.
    const value = items.find(({ current }) => current)?.label ?? `Other ${name}`;
    return <LinkMenu label={name} value={value} items={items} />;
  };

  return (
    <>
      {menu("assignee", "Assignee", [
        { value: "none", label: "Unassigned" },
        ...you.map(({ id, name }) => ({ value: id, label: `${name} (You)` })),
        ...toOptions(others),
      ])}
      {menu("project", "Project", [{ value: "none", label: "No Project" }, ...toOptions(choices.projects)])}
      {menu("label", "Label", toOptions(choices.labels))}
      {menu(
        "priority",
        "Priority",
        choices.priorities.map((priority) => ({ value: priority, label: priorityLabels[priority] })),
      )}
    </>
  );
};

/** The menus, when the tracker has said what there is to choose from. */
export const LoadedMenus = async (props: IssueMenusProps) => (
  <IssueMenus {...props} choices={await listChoices(props.actor)} />
);
