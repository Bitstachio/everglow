import type { MouseEventHandler, ReactNode } from "react";
import { Loading, Skeleton } from "@/components/ui/skeleton";

export type Column = {
  label: string;
  /** Its share of the width, such as "w-[27%]". */
  width: string;
  /** Numbers and times that are compared line up on the right. */
  align?: "right";
};

const alignment = ({ align }: Pick<Column, "align">) => (align === "right" ? "text-right" : "text-left");

const cell =
  "border-b border-gray-400 p-3 align-middle font-normal group-last/row:border-b-0 group-last/row:first:rounded-bl-table group-last/row:last:rounded-br-table";

/**
 * On a wide screen the page scrolls and the header stays at its top. A table the screen is too narrow for has to scroll
 * sideways, and then its header can only stay at the top of the table, so the table scrolls both ways by itself.
 * "relative" keeps text for screen readers inside it, which would make the page as wide as the table.
 */
const region =
  "relative max-h-[calc(100dvh-2rem)] overflow-auto rounded-table ring-1 ring-gray-400 @min-[60rem]:max-h-none @min-[60rem]:overflow-visible print:max-h-none print:overflow-visible";

const HeaderRow = ({ columns }: { columns: Column[] }) => (
  <thead>
    <tr>
      {columns.map(({ label, width, align }) => (
        <th
          key={label}
          scope="col"
          className={`sticky top-0 z-1 border-b border-gray-400 bg-background-subtle px-3 py-2.5 text-[13px] font-medium text-gray-900 first:rounded-tl-table last:rounded-tr-table print:static ${width} ${alignment({ align })}`}
        >
          {label}
        </th>
      ))}
    </tr>
  </thead>
);

type TableProps = {
  /** Names the table for a screen reader. */
  label: string;
  columns: Column[];
  /** The narrowest it gets before it scrolls sideways, such as "min-w-235". At most "min-w-240". */
  minWidth: string;
  children: ReactNode;
};

/** Rows are TableRow, each with one RowHeader and then Cells, in the order of the columns. */
export const Table = ({ label, columns, minWidth, children }: TableProps) => (
  <div className="@container">
    {/* Focusable, so the arrow keys can scroll it when it is wider than the screen. */}
    <div role="region" aria-label={label} tabIndex={0} className={region}>
      <table className={`w-full border-separate border-spacing-0 tabular-nums ${minWidth} print:min-w-0`}>
        <HeaderRow columns={columns} />
        {/* The margin keeps a link that gets the focus from ending up under the header. */}
        <tbody className="[&_a]:scroll-mt-14">{children}</tbody>
      </table>
    </div>
  </div>
);

type TableRowProps = {
  /** For a row that opens something. It needs a link that does the same, for the keyboard and a screen reader. */
  onClick?: MouseEventHandler;
  children: ReactNode;
};

export const TableRow = ({ onClick, children }: TableRowProps) => (
  <tr onClick={onClick} className={`group/row ${onClick ? "cursor-pointer [&:hover>*]:bg-background-subtle" : ""}`}>
    {children}
  </tr>
);

/** What the row is about. A screen reader says it with every cell of the row. */
export const RowHeader = ({ children }: { children: ReactNode }) => (
  <th scope="row" className={`${cell} text-left`}>
    {children}
  </th>
);

export const Cell = ({ muted, align, children }: { muted?: boolean; children: ReactNode } & Pick<Column, "align">) => (
  <td className={`${cell} ${alignment({ align })} ${muted ? "text-gray-900" : ""}`}>{children}</td>
);

type TableSkeletonProps = Omit<TableProps, "children"> & {
  rows?: number;
  /** The height of what a row holds, so that nothing moves when the rows arrive. */
  rowHeight?: string;
};

/** The same table before its rows arrive. */
export const TableSkeleton = ({ label, columns, minWidth, rows = 5, rowHeight = "h-12" }: TableSkeletonProps) => (
  <Loading label={`Loading ${label}`}>
    <div className="overflow-hidden rounded-table ring-1 ring-gray-400">
      <table className={`w-full border-separate border-spacing-0 ${minWidth}`}>
        <HeaderRow columns={columns} />
        <tbody>
          {Array.from({ length: rows }, (_, row) => (
            <TableRow key={row}>
              {columns.map(({ label: name, align }) => (
                <Cell key={name}>
                  <span className={`flex items-center ${rowHeight} ${align === "right" ? "justify-end" : ""}`}>
                    <Skeleton className={align === "right" ? "w-1/3" : "w-3/4"} />
                  </span>
                </Cell>
              ))}
            </TableRow>
          ))}
        </tbody>
      </table>
    </div>
  </Loading>
);
