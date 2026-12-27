"use client";

import { type ReactNode, useEffect, useRef } from "react";
import { PageLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { CopyText } from "@/components/ui/copy-text";
import { Note } from "@/components/ui/note";
import { AGENTS_PATH } from "@/features/mcp/agents-view";
import { addStep, exportLine, KEY_VARIABLE } from "@/features/mcp/connect-steps";
import type { AgentName } from "@/features/work/agent-rules";

const Step = ({ number, title, children }: { number: number; title: string; children: ReactNode }) => (
  <li className="flex flex-col gap-3">
    <h3 className="font-medium">
      {number}. {title}
    </h3>
    {children}
  </li>
);

type ConnectedProps = { agent: AgentName; address: string; /** Only here, until the page is left. */ agentKey: string };

/** The one time the key is shown, with what to do with it. */
export const Connected = ({ agent, address, agentKey }: ConnectedProps) => {
  const card = useRef<HTMLDivElement>(null);
  const add = addStep(agent, address);

  // The form it takes the place of had the focus.
  useEffect(() => card.current?.focus(), []);

  return (
    <div ref={card} tabIndex={-1} className="rounded-card outline-none">
      <Card title="Save the Key and Add the Server">
        <Note tone="amber" role="status" title="Copy the key now">
          It isn’t shown again. If you lose it, revoke this agent and connect it once more.
        </Note>
        <ol className="flex flex-col gap-6">
          <Step number={1} title="Save the Key on Your Computer">
            <p className="text-pretty text-gray-900">
              Add this line at the end of <code className="font-mono text-[13px]">~/.zshrc</code>, or of the file your
              own shell reads when it starts.
            </p>
            <CopyText label="Copy Line With Key" text={exportLine(agentKey)} />
          </Step>
          <Step number={2} title="Tell the Agent Where to Go">
            <p className="text-pretty text-gray-900">{add.text}</p>
            <CopyText label={add.label} text={add.copy} />
          </Step>
          <Step number={3} title="Try It">
            <p className="text-pretty text-gray-900">Ask the agent: “Which Everglow issues are assigned to me?”</p>
          </Step>
        </ol>
        <Note title="Never put the key in a project’s files">
          Files such as .mcp.json and .cursor/mcp.json are committed with the code, for everyone to read. There, write
          only the name {KEY_VARIABLE}.
        </Note>
        <div>
          <PageLink variant="primary" href={AGENTS_PATH}>
            Show Agents
          </PageLink>
        </div>
      </Card>
    </div>
  );
};
