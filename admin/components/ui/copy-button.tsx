"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";

type CopyButtonProps = {
  /** Verb + Noun: "Copy Link". */
  label: string;
} & (
  | { text: string }
  /** A page of the dashboard, copied with its whole address. */
  | { path: string }
);

/** Copies one thing, and says so. */
export const CopyButton = ({ label, ...source }: CopyButtonProps) => {
  const [result, setResult] = useState<"copied" | "failed" | null>(null);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(
        "path" in source ? new URL(source.path, window.location.origin).toString() : source.text,
      );
      setResult("copied");
    } catch {
      setResult("failed");
    }
    setTimeout(() => setResult(null), 2_000);
  };

  return (
    <>
      <Button onClick={copy}>{result === "copied" ? "Copied" : result === "failed" ? "Couldn’t Copy" : label}</Button>
      <span role="status" className="sr-only">
        {result === "copied" && "Copied"}
        {result === "failed" && "It couldn’t be copied."}
      </span>
    </>
  );
};
