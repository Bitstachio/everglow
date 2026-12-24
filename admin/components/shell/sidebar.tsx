"use client";

import { type KeyboardEvent, useId, useRef, useState } from "react";
import { type Account, AccountMenu } from "@/components/shell/account-menu";
import { NavLinks } from "@/components/shell/nav-links";
import type { NavGroup } from "@/components/shell/navigation";
import { Icon } from "@/components/ui/icon";

/** A column beside the page. On a narrow screen, a bar above it that opens with the Menu button. */
export const Sidebar = ({ account, groups }: { account: Account; groups: NavGroup[] }) => {
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  const toggleOpen = () => {
    // Safari doesn't focus a clicked button, and Escape is only heard from inside.
    toggle.current?.focus();
    setOpen(!open);
  };

  const closeOnEscape = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || !open) return;
    setOpen(false);
    toggle.current?.focus();
  };

  return (
    <header
      onKeyDown={closeOnEscape}
      className="flex flex-col border-b border-gray-400 bg-background-subtle px-3 py-2 lg:sticky lg:top-0 lg:h-screen lg:w-60 lg:flex-none lg:border-r lg:border-b-0 lg:py-4 print:hidden"
    >
      <div className="flex min-h-9 items-center justify-between px-3 lg:min-h-7">
        <p className="text-base font-semibold tracking-[-0.02em]">Everglow Admin</p>
        <button
          ref={toggle}
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={toggleOpen}
          className="-mr-2 flex h-9 cursor-pointer items-center gap-2 rounded-control px-2 font-medium hover:bg-gray-100 lg:hidden pointer-coarse:h-11"
        >
          <Icon name={open ? "close" : "menu"} />
          Menu
        </button>
      </div>
      <div id={panelId} className={`min-h-0 flex-1 flex-col gap-2 pt-3 lg:flex ${open ? "flex" : "hidden"}`}>
        {/* The padding leaves room for the focus ring, which scrolling would cut off. */}
        <div className="-mx-1 min-h-0 flex-1 overflow-y-auto p-1">
          <NavLinks groups={groups} onNavigate={() => setOpen(false)} />
        </div>
        <AccountMenu {...account} />
      </div>
    </header>
  );
};
