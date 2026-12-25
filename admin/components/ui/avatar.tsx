import { Icon } from "@/components/ui/icon";

const initialsOf = (name: string) => {
  const words = name.split(/\s+/).filter(Boolean);
  const picked = words.length > 1 ? [words[0]!, words.at(-1)!] : words;
  return picked.map((word) => [...word][0]!.toUpperCase()).join("");
};

const sizes = { small: "size-6", medium: "size-8" };

type AvatarProps = {
  name: string;
  /** An AI agent has a square with a robot, so nobody takes it for a person. */
  isAgent?: boolean;
  size?: keyof typeof sizes;
};

/** Stands for a person or an agent. Decoration only: their name has to be next to it, or said another way. */
export const Avatar = ({ name, isAgent = false, size = "small" }: AvatarProps) => (
  <span
    aria-hidden="true"
    className={`flex flex-none items-center justify-center text-xs font-medium ${sizes[size]} ${isAgent ? "rounded-control bg-purple-100 text-purple-900" : "rounded-full bg-gray-200 text-gray-1000"}`}
  >
    {isAgent ? <Icon name="agent" /> : initialsOf(name)}
  </span>
);
