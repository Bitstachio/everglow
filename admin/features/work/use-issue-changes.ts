import { useCallback, useRef, useState } from "react";
import { saveIssue } from "@/features/work/actions";
import { nameIssue } from "@/features/work/describe-issue";
import { describeNewer, type EditableIssue, type Field, isSame } from "@/features/work/editable-issue";
import { type IssueForm, pickInput } from "@/features/work/issue-form";
import { NO_ANSWER, type Refusal } from "@/features/work/refusals";
import { whyNoAnswer } from "@/lib/no-answer";

type Change = {
  /** The issue's key. */
  key: string;
  field: Field;
  value: IssueForm[Field];
  /** What someone saw when they chose the new value. */
  from: IssueForm[Field];
  /** Whether it was saved. */
  done: (isSaved: boolean) => void;
};

/** What went back to how it was, and why. */
export type Refused = { issues: string[]; fields: Field[]; refusal: Refusal };

/** Someone else can keep saving first. After this many tries it is time to say so. */
const MOST_TRIES = 3;

const withChanges = ({ key, form }: EditableIssue, changes: Change[]): IssueForm =>
  changes.reduce((sum, change) => (change.key === key ? { ...sum, [change.field]: change.value } : sum), form);

const newerOf = (page: EditableIssue, other: EditableIssue | undefined) =>
  other && other.version > page.version ? other : page;

const withoutRepeats = <T>(list: T[]) => [...new Set(list)];

const nameOf = (issue: EditableIssue) => nameIssue({ key: issue.key, title: issue.form.title });

const changedFirst = (field: Field, issue: EditableIssue): Refusal => ({
  message: `This was changed before your choice arrived, so yours wasn’t saved. ${describeNewer(field, issue)} Change it again if you still want to.`,
  next: "reload",
  fields: [],
});

/** The refusals of the tracker are about a form. Here nobody typed anything, so some need other words. */
const pickHelp: Partial<Record<string, string>> = {
  typeId: "This type is no longer on the list, so it wasn’t saved. Reload to see what there is now.",
  areaId: "This area is no longer on the list, so it wasn’t saved. Reload to see what there is now.",
  projectId: "This project is no longer on the list, so it wasn’t saved. Reload to see what there is now.",
  assigneeId: "This person can’t be given issues any more. Reload to see who can.",
  labelIds: "One of these labels is no longer on the list, so nothing was saved. Reload to see what there is now.",
  parentKey: "That issue isn’t there any more, so nothing was saved.",
  blockedByKeys: "One of these issues isn’t there any more, or there are more than 50. Nothing was saved.",
};

const forPick = (refusal: Refusal): Refusal => {
  // A loop names two fields and has words of its own.
  const message = refusal.fields.length === 1 && pickHelp[refusal.fields[0]!];
  return message ? { ...refusal, message, next: "reload" } : refusal;
};

/**
 * Changes single values of the issues on a page, without a form. What was chosen shows at once and is sent in the order
 * it was chosen, each with the version that the one before it made. When it is refused, the old value comes back.
 *
 * When someone else saved a newer version first, the choice is sent again on top of theirs, but only while they left
 * this value alone. The tracker still checks the version each time, so nobody's change is overwritten unseen.
 */
export const useIssueChanges = () => {
  const [answered, setAnswered] = useState<ReadonlyMap<string, EditableIssue>>(new Map());
  const [waiting, setWaiting] = useState<Change[]>([]);
  const [refused, setRefused] = useState<Refused[]>([]);

  // The same for code that waited for an answer. Only issues that were changed here are in it.
  const newest = useRef(new Map<string, EditableIssue>());
  const queue = useRef<Change[]>([]);
  const isSending = useRef(false);

  const learn = (issue: EditableIssue) => {
    const latest = newerOf(issue, newest.current.get(issue.key));
    newest.current.set(issue.key, latest);
    return latest;
  };

  const read = (page: EditableIssue) => {
    const issue = newerOf(page, answered.get(page.key));
    return { issue, form: withChanges(issue, waiting) };
  };

  const sendOne = async ({ key, field, value, from }: Change): Promise<Refusal | null> => {
    for (let tries = 1; ; tries++) {
      const issue = newest.current.get(key)!;
      if (!isSame(issue.form[field], from)) return changedFirst(field, issue);
      const input = pickInput({ ...issue.form, [field]: value }, [field]);
      const answer = await saveIssue(key, { version: issue.version, ...input }).catch((error: unknown) => ({
        refusal: NO_ANSWER[whyNoAnswer(error)],
        newer: undefined,
      }));
      const latest = answer.refusal ? answer.newer : answer.saved;
      if (latest) learn(latest);
      if (!answer.refusal) return null;
      if (!latest || tries === MOST_TRIES) return forPick(answer.refusal);
    }
  };

  const sendAll = async () => {
    if (isSending.current) return;
    isSending.current = true;
    for (let next = queue.current[0]; next; next = queue.current[0]) {
      const sent = next;
      const refusal = await sendOne(sent);
      // What was chosen after it for the same value was built on it. When nobody could answer, or this page is
      // too old, the rest would only fail one by one.
      const isOver = (change: Change) =>
        change === sent ||
        refusal?.next === "retry" ||
        refusal === NO_ANSWER["new-version"] ||
        (refusal !== null && change.key === sent.key && change.field === sent.field);
      const settled = queue.current.filter(isOver);
      queue.current = queue.current.filter((change) => !isOver(change));
      const latest = newest.current.get(sent.key)!;
      setAnswered((earlier) => new Map(earlier).set(sent.key, latest));
      setWaiting(queue.current);
      if (refusal) {
        const issues = withoutRepeats(settled.map(({ key }) => nameOf(newest.current.get(key)!)));
        const fields = withoutRepeats(settled.map(({ field }) => field));
        setRefused((earlier) => [...earlier, { issues, fields, refusal }]);
      }
      settled.forEach(({ done }) => done(!refusal));
    }
    isSending.current = false;
  };

  return {
    /** The newest version of an issue that this page has seen, and what to show: that, with what is on its way. */
    read,
    /** Takes note of a newer version on the page while something is on its way. */
    see: useCallback((issue: EditableIssue) => {
      const known = newest.current.get(issue.key);
      if (known) newest.current.set(issue.key, newerOf(issue, known));
    }, []),
    /** The value as this page knows it now, for code that waited for an answer. */
    now: <F extends Field>({ key, form }: EditableIssue, field: F) => (newest.current.get(key)?.form ?? form)[field],
    /**
     * Resolves once it is clear whether it was saved. `seen` is what someone saw when they began, for when that can be
     * older than what the page shows by now. If the value is another one meanwhile, it is refused and not replaced.
     */
    change: <F extends Field>(page: EditableIssue, field: F, value: IssueForm[F], seen?: IssueForm[F]) => {
      const latest = withChanges(learn(read(page).issue), queue.current)[field];
      const from = seen ?? latest;
      if (isSame(latest, value)) return Promise.resolve(true);
      return new Promise<boolean>((done) => {
        queue.current = [...queue.current, { key: page.key, field, value, from, done }];
        setWaiting(queue.current);
        void sendAll();
      });
    },
    /** For a change that can't even be tried, because the value is no longer the one on the page. */
    refuse: (page: EditableIssue, field: Field) => {
      const issue = learn(read(page).issue);
      const refusal = changedFirst(field, issue);
      setRefused((earlier) => [...earlier, { issues: [nameOf(issue)], fields: [field], refusal }]);
    },
    /** One at a time. */
    refused: refused[0] ?? null,
    forgetRefused: () => setRefused((earlier) => earlier.slice(1)),
  };
};
