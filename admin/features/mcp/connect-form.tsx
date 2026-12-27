"use client";

import { type FormEvent, useState } from "react";
import { Button, PageLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ChoiceCards } from "@/components/ui/choice-cards";
import { SelectField, TextField } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { AGENTS_PATH } from "@/features/mcp/agents-view";
import { Connected } from "@/features/mcp/connected";
import { connectOwnAgent } from "@/features/work/actions";
import { type AgentName, CHANGES_PER_HOUR, CONFIRMATION_HOURS, KEY_DAYS } from "@/features/work/agent-rules";
import { helpFor, titleFor } from "@/features/work/refusals";
import { useAnswer, useFocusOnRefusal } from "@/features/work/use-answer";
import { forgetRequestKey, requestKeyFor } from "@/lib/request-key";
import { useDraft, useIsReady } from "@/lib/use-draft";

const agents: { value: AgentName; label: string }[] = [
  { value: "CLAUDE", label: "Claude Code" },
  { value: "CURSOR", label: "Cursor" },
  { value: "OTHER", label: "Another Tool" },
];

const accesses = [
  { value: "read", label: "Read Only", description: "It can search and read issues and comments." },
  {
    value: "write",
    label: "Read and Write",
    description: `It can also create issues, change them and comment, up to ${CHANGES_PER_HOUR} times an hour.`,
  },
] as const;

type ConnectFormProps = {
  /** Where agents call. */
  address: string;
  /** Whose draft it is. */
  memberId: string;
};

type Form = { agent: AgentName; label: string; access: (typeof accesses)[number]["value"]; days: string };

const start: Form = { agent: "CLAUDE", label: "", access: "read", days: String(KEY_DAYS[0]) };

const lengths = KEY_DAYS.map((days) => ({ value: String(days), label: `${days} days` }));

export const ConnectForm = ({ address, memberId }: ConnectFormProps) => {
  const isReady = useIsReady();
  const formName = `${memberId}:connect-agent`;
  const [draft, setDraft] = useDraft(formName, start);
  const { isBusy, refusal, send } = useAnswer();
  const formRef = useFocusOnRefusal(refusal);
  const [connected, setConnected] = useState<{ agent: AgentName; agentKey: string } | null>(null);

  // It may be connected as it was sent, and only that can be asked for again. The fields stay as they are, so nobody
  // thinks that the key does something else.
  const isFixed = isBusy || refusal?.isUncertain === true;
  const { agent, label, access, days } = draft ?? start;
  const change = (part: Partial<Form>) => {
    if (!isFixed) setDraft({ agent, label, access, days, ...part });
  };

  if (connected) return <Connected {...connected} address={address} />;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const length = KEY_DAYS.find((choice) => String(choice) === days) ?? KEY_DAYS[0];
    const input = { agent, label, canWrite: access === "write", days: length };
    const answer = await send(() => connectOwnAgent(input, requestKeyFor(formName)));
    if (!answer) return;
    if (!answer.refusal || answer.refusal.firstTry) forgetRequestKey(formName);
    if (answer.refusal) return;
    setConnected({ agent, agentKey: answer.saved });
    setDraft(null);
  };

  return (
    <form ref={formRef} inert={!isReady} onSubmit={submit}>
      <Card title="What It May Do">
        {refusal && (
          <Note tone="red" role="alert" title={titleFor(refusal, "Connected")}>
            {refusal.isUncertain
              ? "There was no clear answer, so it may be connected already. Press Connect Agent again: you get its key, and never a second one. The choices stay as they are until then. If you leave instead, look for it on the Agents page and revoke it."
              : refusal.message}
          </Note>
        )}
        <ChoiceCards
          label="Agent"
          isLabelShown
          isInline
          name="agent"
          choices={agents}
          value={agent}
          onChange={(value) => change({ agent: value })}
        />
        <TextField
          label="Where It Runs"
          required
          maxLength={60}
          autoComplete="off"
          value={label}
          onChange={({ target }) => change({ label: target.value })}
          hint="To tell your agents apart, such as “Work laptop”."
          error={helpFor(refusal, "label")}
        />
        <ChoiceCards
          label="Access"
          isLabelShown
          name="access"
          choices={[...accesses]}
          value={access}
          onChange={(value) => change({ access: value })}
        />
        <SelectField
          label="Key Works For"
          value={days}
          onChange={({ target }) => change({ days: target.value })}
          options={lengths}
          hint={`After that, connect the agent again. It also pauses when you haven’t opened the dashboard for ${CONFIRMATION_HOURS} hours, until you do.`}
        />
        <Note>
          The agent acts for you, and only you. Every change shows its name and yours, so you answer for what it does.
        </Note>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" type="submit" isBusy={isBusy}>
            {isBusy ? "Connecting…" : "Connect Agent"}
          </Button>
          <PageLink href={AGENTS_PATH} onClick={() => setDraft(null)}>
            Cancel
          </PageLink>
        </div>
      </Card>
    </form>
  );
};
