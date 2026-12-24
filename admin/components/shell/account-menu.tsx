"use client";

import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { ThemeChoice } from "@/components/shell/theme-choice";
import { Avatar } from "@/components/ui/avatar";
import { ButtonLink } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { LOGOUT_PATH } from "@/lib/auth/paths";

export type Account = {
  name: string | null;
  username: string | null;
  /** Null for someone who isn't staff and may use only the issue tracker. */
  role: "MODERATOR" | "ADMIN" | "UNKNOWN" | null;
};

const roles = { MODERATOR: "Moderator", ADMIN: "Admin", UNKNOWN: "Staff" };

/** Who is signed in, the colors they want, and the way out. */
export const AccountMenu = ({ name, username, role }: Account) => {
  const [open, setOpen] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const handle = username ? `@${username}` : null;
  const title = name ?? handle ?? "Staff";

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: Event) => {
      if (!container.current?.contains(event.target as Node)) setOpen(false);
    };
    // Focus too, so tabbing past the menu closes it.
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("focusin", closeOutside);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("focusin", closeOutside);
    };
  }, [open]);

  const toggleOpen = () => {
    // Safari doesn't focus a clicked button, and Escape is only heard from inside.
    button.current?.focus();
    setOpen(!open);
  };

  const closeOnEscape = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || !open) return;
    event.stopPropagation();
    setOpen(false);
    button.current?.focus();
  };

  return (
    <div ref={container} onKeyDown={closeOnEscape} className="relative border-t border-gray-400 pt-2">
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={toggleOpen}
        className="flex w-full cursor-pointer items-center gap-2.5 rounded-control px-3 py-2 text-left hover:bg-gray-100"
      >
        <Avatar name={name ?? username ?? "Staff"} size="medium" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="sr-only">Account: </span>
          <span className="truncate font-medium">{title}</span>
          <span className="text-[13px] leading-4.5 text-gray-900">{role ? roles[role] : "Work Only"}</span>
        </span>
        <Icon name="chevron" />
      </button>
      {/* Beside a page it opens upwards, over the sidebar. On a narrow screen that would cover the Menu button. */}
      <div
        id={panelId}
        hidden={!open}
        className="mt-1 mb-2 rounded-card bg-background p-3 shadow-card lg:absolute lg:inset-x-0 lg:bottom-full"
      >
        {handle && name && <p className="truncate px-1 pb-3 text-[13px] leading-4.5 text-gray-900">{handle}</p>}
        <div className="flex flex-col gap-3">
          <ThemeChoice />
          <ButtonLink href={LOGOUT_PATH}>Sign Out</ButtonLink>
        </div>
      </div>
    </div>
  );
};
