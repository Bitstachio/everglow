import type { ReactNode } from "react";
import type { Account } from "@/components/shell/account-menu";
import type { NavGroup } from "@/components/shell/navigation";
import { Sidebar } from "@/components/shell/sidebar";

type ShellProps = { account: Account; groups: NavGroup[]; children: ReactNode };

/** The sidebar and the page beside it. A layout decides who gets in before it renders this. */
export const Shell = ({ account: { name, username, role }, groups, children }: ShellProps) => (
  <div className="min-h-screen lg:flex">
    <a
      href="#main"
      className="sr-only rounded-control bg-background px-3 py-2 font-medium shadow-card focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:z-10"
    >
      Skip to Content
    </a>
    <Sidebar account={{ name, username, role }} groups={groups} />
    <main id="main" tabIndex={-1} className="min-w-0 flex-1 p-6 outline-none lg:p-8">
      <div className="mx-auto flex max-w-290 flex-col gap-6">{children}</div>
    </main>
  </div>
);
