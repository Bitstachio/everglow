import { Button, PageLink } from "@/components/ui/button";
import { type ListPage, firstPage, nextPage, previousPage } from "@/lib/list-page";

type PaginationProps = {
  /** Names the links for a screen reader, such as "Report Pages". */
  label: string;
  page: ListPage;
  /** From the server. Null on the last page. */
  nextCursor: string | null;
  /** How many this page shows. The server gives no total, so there is none to show. */
  count: number;
  /** What they are, for one and for more: ["report", "reports"]. */
  nouns: [one: string, many: string];
  /** What the two links say, for a list where "previous" and "next" could mean either way. */
  steps?: [previous: string, next: string];
  /** The address of a page of this list, with its filters. */
  hrefOf: (page: ListPage) => string;
};

const Step = ({ label, rel, href }: { label: string; rel: "prev" | "next"; href: string | null }) =>
  href === null ? (
    <Button disabled>{label}</Button>
  ) : (
    <PageLink href={href} rel={rel}>
      {label}
    </PageLink>
  );

/**
 * Reads the page out loud when it changes, for a screen reader. It goes outside the Suspense around the list: it has to
 * be there already when the page changes.
 */
export const PageStatus = ({ page }: { page: ListPage }) => (
  <p role="status" className="sr-only">
    Page {page.number}
  </p>
);

/**
 * Under a list that pages with a cursor, also when the page is empty. A list that fits on one page only says how many it
 * shows.
 */
export const Pagination = ({
  label,
  page,
  nextCursor,
  count,
  nouns,
  steps = ["Previous", "Next"],
  hrefOf,
}: PaginationProps) => {
  const shown = `${count} ${nouns[count === 1 ? 0 : 1]}`;
  if (page.number === 1 && nextCursor === null) {
    return count > 0 && <p className="text-[13px] text-gray-900 tabular-nums">{shown}</p>;
  }

  const previous = previousPage(page);
  return (
    <nav aria-label={label} className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-[13px] text-gray-900 tabular-nums">
        Page {page.number}, {shown}
      </p>
      <div className="flex flex-wrap gap-2">
        {page.number > 2 && <PageLink href={hrefOf(firstPage)}>First Page</PageLink>}
        <Step label={steps[0]} rel="prev" href={previous && hrefOf(previous)} />
        <Step label={steps[1]} rel="next" href={nextCursor === null ? null : hrefOf(nextPage(page, nextCursor))} />
      </div>
    </nav>
  );
};
