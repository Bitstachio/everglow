import Link from "next/link";
import type { ReactNode } from "react";
import { Icon } from "@/components/ui/icon";

type PageHeaderProps = {
  /** Plain words, or a control that says and changes them. */
  title: ReactNode;
  description: ReactNode;
  /** The list this page was opened from. */
  back?: { href: string; label: string };
  /** Buttons for the whole page, at the end of the row. */
  actions?: ReactNode;
};

export const PageHeader = ({ title, description, back, actions }: PageHeaderProps) => (
  <div className="flex flex-wrap items-end justify-between gap-4">
    <div className="flex min-w-0 flex-[1_1_360px] flex-col gap-1.5">
      {back && (
        <Link
          href={back.href}
          prefetch={false}
          // Easier to hit with a finger than it looks.
          className="relative inline-flex items-center gap-1 self-start text-gray-900 hover:text-gray-1000 pointer-coarse:after:absolute pointer-coarse:after:-inset-3"
        >
          <Icon name="back" />
          {back.label}
        </Link>
      )}
      <h1 className="text-2xl font-semibold tracking-[-0.04em] wrap-anywhere">{title}</h1>
      <p className="max-w-[68ch] text-pretty text-gray-900">{description}</p>
    </div>
    {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
  </div>
);
