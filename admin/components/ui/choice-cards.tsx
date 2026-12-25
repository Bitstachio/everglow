import type { ReactNode } from "react";

export type Choice<Value extends string> = { value: Value; label: string; description?: ReactNode };

type ChoiceCardsProps<Value extends string> = {
  /** What is being chosen. Screen readers only, unless `isLabelShown`. */
  label: string;
  isLabelShown?: boolean;
  name: string;
  choices: Choice<Value>[];
  /** Beside each other, for a few short words. */
  isInline?: boolean;
  /** When the choice counts already and can't be changed any more. */
  isLocked?: boolean;
} &
  /** Null while nothing is chosen yet, for a choice that nobody should make by accident. */
  (
    | { value: Value | null; onChange: (value: Value) => void }
    /** Without `value` the form it is in keeps the choice. */
    | { defaultValue: Value }
  );

/** One of a few, each with a line on what it means. */
export const ChoiceCards = <Value extends string>({
  label,
  isLabelShown = false,
  name,
  choices,
  isInline = false,
  isLocked = false,
  ...state
}: ChoiceCardsProps<Value>) => (
  <fieldset disabled={isLocked} className={`flex min-w-0 gap-2 ${isInline ? "flex-wrap" : "flex-col"}`}>
    <legend className={isLabelShown ? "mb-2 text-sm font-medium" : "sr-only"}>{label}</legend>
    {choices.map((choice) => (
      <label
        key={choice.value}
        className={`flex cursor-pointer items-start rounded-control border border-gray-400 text-sm has-disabled:cursor-default has-disabled:not-has-checked:opacity-50 ${isInline ? "gap-2 px-3 py-1.75 pointer-coarse:py-2.75" : "gap-3 p-3"} has-checked:border-gray-1000 has-checked:bg-background-subtle has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-focus`}
      >
        <input
          type="radio"
          name={name}
          value={choice.value}
          {...("value" in state
            ? { checked: state.value === choice.value, onChange: () => state.onChange(choice.value) }
            : { defaultChecked: state.defaultValue === choice.value })}
          className="mt-[3px] flex-none accent-gray-1000 outline-none"
        />
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="font-medium wrap-anywhere">{choice.label}</span>
          {choice.description && (
            <span className="text-[13px] leading-4.5 text-pretty wrap-break-word text-gray-900">
              {choice.description}
            </span>
          )}
        </span>
      </label>
    ))}
  </fieldset>
);
