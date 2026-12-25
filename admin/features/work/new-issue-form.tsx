"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useId, useState } from "react";
import { MarkdownEditor } from "@/components/editor/markdown-editor";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ChoiceCards } from "@/components/ui/choice-cards";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { TextField } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { PageHeader } from "@/components/ui/page-header";
import { addIssue } from "@/features/work/actions";
import { issueHref } from "@/features/work/describe-issue";
import { DetailFields } from "@/features/work/detail-fields";
import { IssueColumns } from "@/features/work/issue-columns";
import { emptyForm, type FormChoices, type IssueForm, toInput } from "@/features/work/issue-form";
import { isUntouched, templateFor } from "@/features/work/issue-templates";
import { helpFor, titleFor } from "@/features/work/refusals";
import { useAnswer, useFocusOnRefusal } from "@/features/work/use-answer";
import { forgetRequestKey, requestKeyFor } from "@/lib/request-key";
import { useDraft, useIsReady } from "@/lib/use-draft";

type NewIssueFormProps = {
  choices: FormChoices;
  /** The key of the issue it will be a part of. */
  parent: string | null;
  /** Whose draft it is. */
  memberId: string;
};

export const NewIssueForm = ({ choices, parent, memberId }: NewIssueFormProps) => {
  const router = useRouter();
  const formId = useId();
  const isReady = useIsReady();
  const draftKey = `${memberId}:new-issue:${parent ?? ""}`;
  const [draft, setDraft] = useDraft(draftKey, emptyForm);
  /** What was created, still on the screen until the new issue's page is. */
  const [created, setCreated] = useState<IssueForm | null>(null);
  const [isDiscarding, setIsDiscarding] = useState(false);
  const { isBusy, refusal, send } = useAnswer();
  const formRef = useFocusOnRefusal(refusal);

  const firstType = choices.types[0];
  const start: IssueForm = {
    ...emptyForm,
    typeId: firstType?.id ?? "",
    description: templateFor(firstType?.name),
    parent: parent ?? "",
  };
  const form = created ?? draft ?? start;
  const isWorking = isBusy || created !== null;
  const change = (part: Partial<IssueForm>) => {
    // What is typed after it was sent would be in no issue. The fields stay as they are, so nobody thinks it is.
    if (!isWorking) setDraft({ ...form, ...part });
  };

  const chooseType = (typeId: string) => {
    const name = choices.types.find(({ id }) => id === typeId)?.name;
    change({ typeId, ...(isUntouched(form.description) && { description: templateFor(name) }) });
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    // Cmd+Enter sends a form also when its button is switched off.
    if (isWorking) return;
    const answer = await send(() => addIssue(toInput(form), requestKeyFor(draftKey)));
    if (!answer) return;
    if (!answer.refusal || answer.refusal.firstTry) forgetRequestKey(draftKey);
    if (answer.refusal) return;
    setCreated(form);
    setDraft(null);
    router.push(issueHref(answer.saved));
  };

  const cancelHref = parent ? issueHref(parent) : "/issues";
  const cancel = () => (draft ? setIsDiscarding(true) : router.push(cancelHref));
  const discard = async () => {
    setDraft(null);
    forgetRequestKey(draftKey);
    router.push(cancelHref);
    return null;
  };

  return (
    <>
      <PageHeader
        back={{ href: cancelHref, label: parent ?? "Issues" }}
        title={parent ? "New Sub-Issue" : "New Issue"}
        description={
          parent ? `A part of ${parent}, which can’t close before this one.` : "One piece of work for the team."
        }
        actions={
          <>
            <Button onClick={cancel} disabled={isWorking}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" form={formId} isBusy={isWorking}>
              {isWorking ? "Creating…" : "Create Issue"}
            </Button>
          </>
        }
      />
      <form id={formId} ref={formRef} inert={!isReady} onSubmit={submit} className="flex flex-col gap-6">
        {refusal && (
          <Note tone="red" role="alert" title={titleFor(refusal, "Created")}>
            {refusal.message}
            {refusal.firstTry?.issueKey && (
              <>
                {" "}
                <Link href={issueHref(refusal.firstTry.issueKey)} className="font-medium underline">
                  Open {refusal.firstTry.issueKey}
                </Link>
              </>
            )}
          </Note>
        )}
        <IssueColumns
          main={
            <Card title="What It Is About">
              <ChoiceCards
                label="Type"
                isLabelShown
                isInline
                name="type"
                value={form.typeId}
                onChange={chooseType}
                choices={choices.types.map(({ id, name }) => ({ value: id, label: name }))}
              />
              {helpFor(refusal, "typeId") && (
                <p className="text-[13px] leading-4.5 text-red-900">{helpFor(refusal, "typeId")}</p>
              )}
              <TextField
                label="Title"
                required
                maxLength={200}
                value={form.title}
                onChange={({ target }) => change({ title: target.value })}
                hint="Say what should be done: “Keep the typed event name after an error”."
                error={helpFor(refusal, "title")}
              />
              <MarkdownEditor
                label="Description"
                rows={12}
                maxLength={50_000}
                value={form.description}
                onChange={(description) => change({ description })}
                people={choices.members}
                error={helpFor(refusal, "description")}
              />
            </Card>
          }
          side={
            <Card title="Details">
              <DetailFields form={form} onChange={change} choices={choices} refusal={refusal} />
            </Card>
          }
        />
      </form>
      {isDiscarding && (
        <ConfirmDialog
          title="Discard Issue"
          about={form.title.trim() || "A new issue without a title"}
          finalWord={null}
          action="Discard Issue"
          variant="error"
          onConfirm={discard}
          onClose={() => setIsDiscarding(false)}
        >
          <p>What you wrote here is deleted. This can’t be undone.</p>
        </ConfirmDialog>
      )}
    </>
  );
};
