import { SelectField, TextField } from "@/components/ui/field";
import { priorityLabels, statusLabels } from "@/features/work/describe-issue";
import type { IssuePriority, IssueStatus } from "@/features/work/generated/enums";
import type { FormChoices, IssueForm } from "@/features/work/issue-form";
import { helpFor, type Refusal } from "@/features/work/refusals";

type Named = { id: string; name: string };

type DetailFieldsProps = {
  form: IssueForm;
  onChange: (change: Partial<IssueForm>) => void;
  choices: FormChoices;
  refusal: Refusal | null;
};

const optionsOf = (rows: Named[]) => rows.map(({ id, name }) => ({ value: id, label: name }));
const entriesOf = <T extends string>(labels: Record<T, string>) =>
  (Object.entries(labels) as [T, string][]).map(([value, label]) => ({ value, label }));

/** Everything about a new issue but its type and its text, one field under the other. */
export const DetailFields = ({ form, onChange, choices, refusal }: DetailFieldsProps) => (
  <>
    <SelectField
      label="Status"
      value={form.status}
      onChange={({ target }) => onChange({ status: target.value as IssueStatus })}
      options={entriesOf(statusLabels)}
    />
    <SelectField
      label="Priority"
      value={form.priority}
      onChange={({ target }) => onChange({ priority: target.value as IssuePriority })}
      options={entriesOf(priorityLabels)}
    />
    <SelectField
      label="Area"
      required
      value={form.areaId}
      onChange={({ target }) => onChange({ areaId: target.value })}
      options={[...(form.areaId ? [] : [{ value: "", label: "Choose an Area" }]), ...optionsOf(choices.areas)]}
      error={helpFor(refusal, "areaId")}
    />
    <SelectField
      label="Assignee"
      value={form.assigneeId}
      onChange={({ target }) => onChange({ assigneeId: target.value })}
      options={[{ value: "", label: "Unassigned" }, ...optionsOf(choices.members)]}
      error={helpFor(refusal, "assigneeId")}
    />
    <SelectField
      label="Project"
      value={form.projectId}
      onChange={({ target }) => onChange({ projectId: target.value })}
      options={[{ value: "", label: "No Project" }, ...optionsOf(choices.projects)]}
      error={helpFor(refusal, "projectId")}
    />
    {choices.labels.length > 0 && (
      <fieldset className="flex flex-col gap-1.5 text-sm">
        <legend className="mb-1.5 font-medium">Labels</legend>
        {choices.labels.map(({ id, name }) => (
          <label key={id} className="flex cursor-pointer items-center gap-2 pointer-coarse:min-h-11">
            <input
              type="checkbox"
              checked={form.labelIds.includes(id)}
              onChange={({ target }) =>
                onChange({
                  labelIds: target.checked ? [...form.labelIds, id] : form.labelIds.filter((other) => other !== id),
                })
              }
              className="size-4 flex-none accent-gray-1000"
            />
            <span className="wrap-anywhere">{name}</span>
          </label>
        ))}
        {helpFor(refusal, "labelIds") && (
          <p className="text-[13px] leading-4.5 text-red-900">{helpFor(refusal, "labelIds")}</p>
        )}
      </fieldset>
    )}
    <TextField
      label="Parent Issue"
      value={form.parent}
      onChange={({ target }) => onChange({ parent: target.value })}
      placeholder="None"
      autoComplete="off"
      spellCheck={false}
      hint="The key of the issue this one is a part of."
      error={helpFor(refusal, "parentKey")}
    />
    <TextField
      label="Blocked By"
      value={form.blockedBy}
      onChange={({ target }) => onChange({ blockedBy: target.value })}
      placeholder="Nothing"
      autoComplete="off"
      spellCheck={false}
      hint="The keys of the issues it waits for, with commas between them."
      error={helpFor(refusal, "blockedByKeys")}
    />
  </>
);
