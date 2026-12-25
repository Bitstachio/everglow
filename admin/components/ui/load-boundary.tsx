"use client";

import { catchError } from "next/error";
import { type ReactNode, type RefObject, useRef } from "react";
import { Note } from "@/components/ui/note";
import { RetryButton } from "@/components/ui/retry-button";
import { describeLoadError } from "@/lib/api/too-many-requests";

type FailedProps = {
  /** What is missing when it fails, to start a sentence: "The reports". */
  what: string;
  /** Right before what was missing. */
  place: RefObject<HTMLElement | null>;
};

const Boundary = catchError<FailedProps>(({ what, place }, { error, retry }) => (
  <Note tone="amber" role="alert" action={<RetryButton retry={retry} next={place} />}>
    {what} didn’t load. {describeLoadError(error, "Everglow didn’t answer the way it should.")}
  </Note>
));

/**
 * Around one part of a page that loads by itself. When that part fails, only it says so and the rest stays usable. It
 * goes around the part's Suspense, and needs a new key when the address asks for something else.
 */
export const LoadBoundary = ({ what, children }: Pick<FailedProps, "what"> & { children: ReactNode }) => {
  const place = useRef<HTMLSpanElement>(null);

  return (
    <>
      {/* Takes no room, and stays while the part comes and goes. From here, Tab goes to the first thing in the part. */}
      <span ref={place} tabIndex={-1} className="absolute outline-none" />
      <Boundary what={what} place={place}>
        {children}
      </Boundary>
    </>
  );
};
