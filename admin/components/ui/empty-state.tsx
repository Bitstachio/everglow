import type { ReactNode } from "react";

type EmptyStateProps = {
  title: string;
  description: ReactNode;
  /** "h1" when it stands in the place of a whole page. */
  heading?: "h1" | "h2";
  children?: ReactNode;
};

/** In the place of a list or a table that has nothing to show. */
export const EmptyState = ({ title, description, heading: Heading = "h2", children }: EmptyStateProps) => (
  <div className="flex flex-col items-center gap-2 rounded-table px-6 py-12 text-center ring-1 ring-gray-400">
    <Heading className="text-base font-semibold">{title}</Heading>
    <p className="max-w-[60ch] text-pretty text-gray-900">{description}</p>
    {children && <div className="mt-2 flex flex-wrap justify-center gap-2">{children}</div>}
  </div>
);
