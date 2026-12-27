"use client";

import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { Card } from "@/components/ui/card";
import { DoneStatus } from "@/components/ui/done-status";

type Say = (
  /** Null when something new is on its way, so that the last one isn't taken for it. */
  what: string | null,
  options?: { /** Someone is still typing, so the focus stays there. */ isTyping?: boolean },
) => void;

const SayDone = createContext<Say>(() => {});

/** Says at the top of the card what was done, also when what it was done to went away with it. */
export const useSayDone = () => useContext(SayDone);

type DoneCardProps = {
  /** Where a link to this card leads. */ id: string;
  title: string;
  description?: string;
  children: ReactNode;
};

export const DoneCard = ({ id, title, description, children }: DoneCardProps) => {
  const [done, setDone] = useState<{ what: string; isTyping: boolean } | null>(null);
  const card = useRef<HTMLDivElement>(null);

  // The button that did it may be gone, and the focus would start again at the top of the page. An effect, because
  // nothing behind a dialog can take the focus before that dialog has closed.
  useEffect(() => {
    if (done && !done.isTyping) card.current?.focus({ preventScroll: true });
  }, [done]);

  const say: Say = (what, { isTyping = false } = {}) => setDone(what === null ? null : { what, isTyping });

  return (
    <div id={id} ref={card} tabIndex={-1} className="scroll-mt-6 rounded-card outline-none">
      <Card title={title} description={description} action={<DoneStatus>{done?.what}</DoneStatus>}>
        <SayDone value={say}>{children}</SayDone>
      </Card>
    </div>
  );
};
