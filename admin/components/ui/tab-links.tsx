import Link from "next/link";

export type LinkChoice = { label: string; href: string; current: boolean };

type LinkChoicesProps = { /** Names the group for a screen reader. */ label: string; items: LinkChoice[] };

/** Views of one page. Links and not a tablist, because each has its own address and the back button works. */
export const TabLinks = ({ label, items }: LinkChoicesProps) => (
  <nav aria-label={label} className="border-b border-gray-400">
    <ul className="-mb-px flex flex-wrap gap-x-6">
      {items.map(({ label: name, href, current }) => (
        <li key={name}>
          <Link
            href={href}
            prefetch={false}
            aria-current={current ? "page" : undefined}
            className="flex h-10 items-center border-b-2 border-transparent font-medium text-gray-900 hover:text-gray-1000 aria-[current=page]:border-gray-1000 aria-[current=page]:text-gray-1000 pointer-coarse:h-11 pointer-coarse:min-w-11 pointer-coarse:justify-center"
          >
            {name}
          </Link>
        </li>
      ))}
    </ul>
  </nav>
);

/** Other ways to show the same things, such as a list or a board. */
export const SwitchLinks = ({ label, items }: LinkChoicesProps) => (
  <nav aria-label={label} className="rounded-control bg-gray-100 p-0.5">
    <ul className="flex gap-0.5">
      {items.map(({ label: name, href, current }) => (
        <li key={name}>
          <Link
            href={href}
            prefetch={false}
            aria-current={current ? "page" : undefined}
            className="flex h-7 items-center rounded-control px-3 font-medium text-gray-900 hover:text-gray-1000 aria-[current=page]:bg-background aria-[current=page]:text-gray-1000 aria-[current=page]:shadow-card pointer-coarse:h-11"
          >
            {name}
          </Link>
        </li>
      ))}
    </ul>
  </nav>
);
