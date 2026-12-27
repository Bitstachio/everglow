"use client";

import { createContext, useContext } from "react";
import { BoxLook, boxPlace } from "@/features/work/box-look";
import { useIssueEditor } from "@/features/work/issue-editor";
import { isSameButBoxes, isTicked, tick } from "@/features/work/tick";

/** The description as it was when the page was drawn, which the places of its boxes belong to. */
export const DrawnDescription = createContext("");

type TickBoxProps = {
  /** Where its "[" stands in the description. */
  at: number;
  /** What it is for. */
  label: string;
};

/** A box in the description. Ticking it changes one letter of the text and saves it at once. */
export const TickBox = ({ at, label }: TickBoxProps) => {
  const { form, change, refuse } = useIssueEditor();
  const drawn = useContext(DrawnDescription);
  // A box that was ticked just now leaves everything in its place. Any other change may have moved this one.
  const isInPlace = isSameButBoxes(drawn, form.description);
  const checked = isTicked(isInPlace ? form.description : drawn, at);

  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      onClick={() => {
        if (isInPlace) void change("description", tick(form.description, at));
        else refuse("description");
      }}
      // Easier to hit than it looks.
      className={`${boxPlace} cursor-pointer after:absolute after:-inset-1.5 hover:outline-2 hover:outline-gray-400`}
    >
      <BoxLook isChecked={checked} />
    </button>
  );
};
