"use client";

import { Button } from "@/components/ui/button";
import { csvOf, type CsvValue } from "@/features/measure/csv";

type ExportButtonProps = {
  /** Without the ending: "growth-2026-11-21-to-2026-12-20". */
  fileName: string;
  header: string[];
  rows: CsvValue[][];
};

/** Saves the numbers that the page already has, one row per day. Nothing is asked from Everglow again. */
export const ExportButton = ({ fileName, header, rows }: ExportButtonProps) => {
  const save = () => {
    const url = URL.createObjectURL(new Blob([csvOf(header, rows)], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${fileName}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return <Button onClick={save}>Export CSV</Button>;
};

/** In its place while the numbers are on their way. */
export const ExportSkeleton = () => <Button disabled>Export CSV</Button>;
