import Form from "next/form";
import { Icon } from "@/components/ui/icon";

type SearchFieldProps = {
  /** The page that answers. What was typed arrives there as the parameter `name`. */
  action: string;
  name: string;
  /** Says what it searches. Screen readers only: the placeholder says it to everyone else. */
  label: string;
  placeholder: string;
  defaultValue?: string;
  /** The rest of the address, which the search should leave as it is. */
  keep?: Record<string, string>;
};

/** A search beside other filters. It searches on Enter, and searching for nothing shows everything again. */
export const SearchField = ({ action, name, label, placeholder, defaultValue, keep = {} }: SearchFieldProps) => {
  return (
    <Form action={action} prefetch={false} role="search" className="min-w-0 flex-[1_1_260px]">
      {Object.entries(keep).map(([key, value]) => (
        <input key={key} type="hidden" name={key} value={value} />
      ))}
      <label className="flex h-9 items-center gap-2 rounded-control border border-gray-700 px-2.5 text-gray-900 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-focus pointer-coarse:h-11">
        <Icon name="search" />
        <span className="sr-only">{label}</span>
        <input
          type="search"
          name={name}
          defaultValue={defaultValue}
          placeholder={placeholder}
          autoComplete="off"
          spellCheck={false}
          className="min-w-0 flex-1 bg-transparent text-gray-1000 outline-none placeholder:text-gray-900"
        />
      </label>
    </Form>
  );
};
