import { type ComponentProps, type ReactNode, useId } from "react";
import { Icon } from "@/components/ui/icon";

type FieldProps = {
  label: string;
  hint?: ReactNode;
  /** Why the value was refused, and what to do instead. */
  error?: string;
};

const control =
  "h-10 w-full min-w-0 rounded-control border border-gray-700 bg-background px-3 text-gray-1000 placeholder:text-gray-900 pointer-coarse:h-11";

const describe = (id: string, { hint, error }: Omit<FieldProps, "label">) => ({
  "aria-invalid": error ? true : undefined,
  "aria-describedby": [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ") || undefined,
});

const Field = ({ id, label, hint, error, children }: FieldProps & { id: string; children: ReactNode }) => (
  <div className="flex flex-col gap-1.5 text-sm">
    <label htmlFor={id} className="font-medium wrap-anywhere">
      {label}
    </label>
    {children}
    {hint && (
      <p id={`${id}-hint`} className="text-[13px] leading-4.5 text-pretty text-gray-900">
        {hint}
      </p>
    )}
    {error && (
      <p id={`${id}-error`} className="text-[13px] leading-4.5 text-pretty text-red-900">
        {error}
      </p>
    )}
  </div>
);

type TextFieldProps = FieldProps & Omit<ComponentProps<"input">, "id" | "className">;

/** One line to fill in. `type` can be "date" or "datetime-local" too. The browser checks required, min and max. */
export const TextField = ({ label, hint, error, ...props }: TextFieldProps) => {
  const id = useId();
  return (
    <Field id={id} label={label} hint={hint} error={error}>
      <input id={id} {...describe(id, { hint, error })} className={control} {...props} />
    </Field>
  );
};

type SelectFieldProps = FieldProps &
  Omit<ComponentProps<"select">, "id" | "className" | "children"> & { options: { value: string; label: string }[] };

/** One of a list, when each option says enough by its name. */
export const SelectField = ({ label, hint, error, options, ...props }: SelectFieldProps) => {
  const id = useId();
  return (
    <Field id={id} label={label} hint={hint} error={error}>
      <div className="relative">
        <select
          id={id}
          {...describe(id, { hint, error })}
          className={`${control} cursor-pointer appearance-none pr-9 text-ellipsis`}
          {...props}
        >
          {options.map(({ value, label: text }) => (
            <option key={value} value={value}>
              {text}
            </option>
          ))}
        </select>
        <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center">
          <Icon name="chevron" />
        </span>
      </div>
    </Field>
  );
};
