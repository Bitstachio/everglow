import { useEffect } from "react";
import type { FieldValues, UseFormReturn } from "react-hook-form";

/** Why the last save failed is gone as soon as something is typed. The form itself only drops it on the next save. */
export const useClearSaveError = <Values extends FieldValues, Context, Output>({
  subscribe,
  clearErrors,
}: UseFormReturn<Values, Context, Output>) => {
  useEffect(
    () =>
      subscribe({
        formState: { values: true },
        callback: ({ type }) => {
          if (type === "change") clearErrors("root");
        },
      }),
    [subscribe, clearErrors],
  );
};
