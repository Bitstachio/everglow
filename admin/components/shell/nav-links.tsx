"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useId } from "react";
import { isCurrent, type NavGroup } from "@/components/shell/navigation";
import { Icon } from "@/components/ui/icon";

const Group = ({ group, onNavigate }: { group: NavGroup; onNavigate: () => void }) => {
  const pathname = usePathname();
  const labelId = useId();

  return (
    <div className="flex flex-col gap-0.5">
      {group.label && (
        <h2 id={labelId} className="px-3 pt-4 pb-1.5 text-xs font-medium text-gray-900">
          {group.label}
        </h2>
      )}
      <ul aria-labelledby={group.label ? labelId : undefined} className="flex flex-col gap-0.5">
        {group.items.map(({ label, href, icon }) => (
          <li key={href}>
            <Link
              href={href}
              aria-current={isCurrent(href, pathname) ? "page" : undefined}
              onClick={onNavigate}
              className="flex h-9 items-center gap-2.5 rounded-control px-3 text-gray-900 hover:bg-gray-100 aria-[current=page]:bg-gray-200 aria-[current=page]:font-medium aria-[current=page]:text-gray-1000 pointer-coarse:h-11"
            >
              <Icon name={icon} />
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
};

export const NavLinks = ({ groups, onNavigate }: { groups: NavGroup[]; onNavigate: () => void }) => (
  <nav aria-label="Main" className="flex flex-col gap-0.5">
    {groups
      .filter((group) => group.items.length > 0)
      .map((group) => (
        <Group key={group.label ?? "top"} group={group} onNavigate={onNavigate} />
      ))}
  </nav>
);
