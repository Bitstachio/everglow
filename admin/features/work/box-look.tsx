import { Icon } from "@/components/ui/icon";

/** At the start of its line, in the room the list leaves for it. */
export const boxPlace = "absolute top-0.5 left-0 flex size-4 rounded-[3px]";

/** The box of a checklist, whether it can be ticked or not. */
export const BoxLook = ({ isChecked }: { isChecked: boolean }) => (
  <span
    className={`flex size-4 items-center justify-center rounded-[3px] border ${isChecked ? "border-gray-1000 bg-gray-1000 text-on-primary" : "border-gray-700"}`}
  >
    {isChecked && <Icon name="check" />}
  </span>
);
