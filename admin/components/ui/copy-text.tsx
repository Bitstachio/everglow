import { CopyButton } from "@/components/ui/copy-button";

type CopyTextProps = { /** Verb + Noun: "Copy Command". */ label: string; text: string };

/** Something to paste elsewhere, shown as it is, with a button that copies it. */
export const CopyText = ({ label, text }: CopyTextProps) => (
  <div className="flex flex-col items-start gap-3">
    <p className="w-full rounded-control bg-background-subtle px-3 py-2.5 font-mono text-[13px] wrap-anywhere whitespace-pre-wrap">
      {text}
    </p>
    <CopyButton label={label} text={text} />
  </div>
);
