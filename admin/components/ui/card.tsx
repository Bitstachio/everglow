import type { ReactNode } from "react";

type CardProps = {
  title: string;
  description?: string;
  /** A link or button for the whole card, at the end of its title. */
  action?: ReactNode;
  children?: ReactNode;
};

export const Card = ({ title, description, action, children }: CardProps) => (
  <section className="flex min-w-0 flex-col gap-5 rounded-card bg-background p-6 shadow-card">
    <div className="flex flex-wrap items-start justify-between gap-3">
      {/* A title alone needs less room, so that a button still fits beside it in a narrow card. */}
      <div className={`flex min-w-0 flex-col gap-1 ${description ? "flex-[1_1_220px]" : "flex-[1_1_100px]"}`}>
        <h2 className="text-base font-semibold tracking-[-0.02em]">{title}</h2>
        {description && <p className="text-pretty text-gray-900">{description}</p>}
      </div>
      {action}
    </div>
    {children}
  </section>
);
