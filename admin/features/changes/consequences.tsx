import { Note } from "@/components/ui/note";

/** Something to read before the rest. Red for what is lost for good. */
export type Warning = { title: string; text: string; tone?: "amber" | "red" };

type ConsequencesProps = {
  warnings?: Warning[];
  /** A paragraph each. */
  texts: string[];
};

/** What a dialog says before its change is made. */
export const Consequences = ({ warnings = [], texts }: ConsequencesProps) => (
  <>
    {warnings.map(({ title, text, tone = "amber" }) => (
      <Note key={title} tone={tone} title={title}>
        {text}
      </Note>
    ))}
    {texts.map((text) => (
      <p key={text}>{text}</p>
    ))}
  </>
);
