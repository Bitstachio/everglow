import type { ReactNode } from "react";
import { Card } from "@/components/ui/card";
import { Note } from "@/components/ui/note";
import { DateTime, DeadlineTitle } from "@/components/ui/time";
import { describeOverdue } from "@/features/reports/describe-report";
import { keepsPicture } from "@/features/reports/reported-picture";
import type { Report } from "@/lib/api/reports";
import { HOUR } from "@/lib/time";

/** How long there is, and what the law or the team asks for. Only an open report has a deadline. */
export const DeadlineNote = ({ report, now }: { report: Report; now: number }) => {
  const at = report.dueAt;
  if (report.status !== "OPEN" || !at) return null;

  const title = <DeadlineTitle at={at} now={now} overdue={describeOverdue(report)} />;

  if (report.removalDueAt) {
    return (
      <Note tone="red" title={title}>
        The TAKE IT DOWN Act requires removal by <DateTime at={at} />. A request from the person shown is enough; you
        don’t have to prove it.
      </Note>
    );
  }
  if (report.reason === "CHILD_SAFETY") {
    return (
      <Note tone="red" title={title}>
        Act on this now. The goal is 24 hours, and the law asks to report it as soon as reasonably possible.
      </Note>
    );
  }
  if (report.queue === "ORGANIZERS") {
    return (
      <Note title="With the Organizers">
        They can still handle this. It moves to the platform queue around <DateTime at={at} />, and you can decide it
        before then.
      </Note>
    );
  }
  const left = Date.parse(at) - now;
  return (
    <Note tone={left < 0 ? "red" : left < 6 * HOUR ? "amber" : "gray"} title={title}>
      The goal is to decide within 24 hours of a report reaching this queue.
    </Note>
  );
};

type Step = { title: string; text: ReactNode };

const REMOVE_MEMBER: Step = {
  title: "Remove the member with all their photos",
  text: "Every identical copy in other events goes too. Each gets its own report, already upheld, about whoever added it: go through these steps for them as well.",
};

/** Either decision closes the report, so the one that fits has to come first. Each has the name it has in the form. */
const removePictureOr = ({ reportedUserId, eventId }: Report): Step => {
  const picture = reportedUserId === null ? "Remove Copies" : "Remove Picture";
  const canRemoveMember = reportedUserId !== null && eventId !== null;
  return {
    title: `Remove the picture, or ${canRemoveMember ? "the member with all their photos" : "uphold the report"}`,
    text: `If it is their profile picture, choose ${picture}. Every identical image elsewhere goes too, each with its own report, already upheld: go through these steps for whoever added it as well. If it is what they do, choose ${
      canRemoveMember ? "Remove Member" : "Uphold Report"
    }. Either one closes this report.`,
  };
};

const stepsFor = (report: Report): Step[] => [
  {
    title: "Look only as far as you need",
    text: "Judge whether it looks like child sexual abuse material. Never copy, forward or download it.",
  },
  {
    title: "If it does, report it first",
    text: "To the NCMEC CyberTipline, with Everglow’s provider account. For someone or an event in Canada, to Cybertip.ca and the police too.",
  },
  { title: "Record the number", text: "The report and its evidence are then kept for at least a year." },
  keepsPicture(report) ? removePictureOr(report) : REMOVE_MEMBER,
  {
    title: "Look at the reports on their other photos",
    text: "Those for child safety stay open, also when the photos went with the member. Decide each one: it can be upheld for a photo that is gone too.",
  },
  { title: "Suspend the account", text: "Decide the reports on their photos first, because those stay open." },
  {
    title: "Uphold the report if it is still open",
    text: "That works once they are removed or their account or event is suspended. Never dismiss a report that was right.",
  },
  { title: "Tell nobody involved why", text: "Nothing they see may get in the way of an investigation." },
];

/** The procedure of Everglow's moderation runbook, which has to be followed in this order. */
export const ChildSafetySteps = ({ report }: { report: Report }) => (
  <Card
    title="Child Safety Steps"
    description="If it isn’t child sexual abuse material, dismiss it or decide it like any other report."
  >
    <ol className="flex list-decimal flex-col gap-3 pl-5 marker:text-gray-900">
      {stepsFor(report).map(({ title, text }) => (
        <li key={title} className="pl-1">
          <span className="font-medium">{title}.</span> <span className="text-gray-900">{text}</span>
        </li>
      ))}
    </ol>
  </Card>
);
