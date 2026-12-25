"use client";

import Link from "next/link";
import { useState } from "react";
import { Icon } from "@/components/ui/icon";

type CopyIdProps = {
  id: string;
  /** What it is the ID of, such as "Report". */
  of: string;
  /** The page it leads to. Never fetched ahead: opening one can be logged under the moderator's name. */
  href?: string;
};

/** An ID nobody reads but people pass on: shortened, with a button that copies all of it. */
export const CopyId = ({ id, of, href }: CopyIdProps) => {
  const [result, setResult] = useState<"copied" | "failed" | null>(null);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(id);
      setResult("copied");
    } catch {
      setResult("failed");
    }
  };

  // When it can't be copied, show all of it, to select by hand.
  const shown = result === "failed" ? id : `${id.slice(0, 4)}…${id.slice(-4)}`;

  return (
    <span className="inline-flex max-w-full items-center gap-1">
      <span title={id} className="font-mono text-[13px] wrap-anywhere">
        {href ? (
          <Link href={href} prefetch={false} aria-label={`${of} ${shown}`} className="font-medium hover:underline">
            {shown}
          </Link>
        ) : (
          shown
        )}
      </span>
      <button
        type="button"
        aria-label={`Copy ${of} ID`}
        onClick={copy}
        className="-my-1 flex size-7 flex-none cursor-pointer items-center justify-center rounded-control text-gray-900 hover:bg-gray-100 hover:text-gray-1000 pointer-coarse:-my-3 pointer-coarse:size-11"
      >
        <Icon name={result === "copied" ? "check" : "copy"} />
      </button>
      <span role="status" className="sr-only">
        {result === "copied" && "Copied"}
        {result === "failed" && "It couldn’t be copied. Select it instead."}
      </span>
    </span>
  );
};
