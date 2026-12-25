import Link from "next/link";
import type { ComponentProps } from "react";

const variants = {
  primary: "border-gray-1000 bg-gray-1000 text-on-primary",
  secondary: "border-gray-400 bg-background text-gray-1000 hover:bg-gray-100",
  tertiary: "border-transparent bg-transparent text-gray-1000 hover:bg-gray-100",
  /** For actions that take something away, such as suspending an event. */
  error: "border-error bg-error text-on-error",
};

/** A finger needs 44px. */
const sizes = {
  medium: "h-8 px-3 pointer-coarse:h-11",
  /** For the one action on a card that stands alone, such as signing in. */
  large: "h-10 px-4 pointer-coarse:h-11",
};

type Look = {
  variant?: keyof typeof variants;
  size?: keyof typeof sizes;
  /** As wide as what it is in, for buttons under each other on a narrow card. */
  isWide?: boolean;
};

/** Gray and not see-through, so that "Working…" can still be read. */
const off =
  "disabled:cursor-not-allowed disabled:border-gray-400 disabled:bg-gray-100 disabled:text-gray-900 aria-disabled:cursor-not-allowed aria-disabled:border-gray-400 aria-disabled:bg-gray-100 aria-disabled:text-gray-900";

const look = ({ variant = "secondary", size = "medium", isWide = false }: Look) =>
  `${isWide ? "w-full" : ""} inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-control border text-sm font-medium whitespace-nowrap ${sizes[size]} ${variants[variant]} ${off}`;

type ButtonProps = Omit<ComponentProps<"button">, "className"> &
  Look & {
    /** Working on it: looks disabled and does nothing, but keeps the focus, which a disabled button would lose. */
    isBusy?: boolean;
  };

/** Label it Verb + Noun in Title Case: "Suspend Event". Defaults to type="button" so it never submits by accident. */
export const Button = ({ variant, size, isWide, isBusy, type = "button", ...props }: ButtonProps) => (
  <button
    type={type}
    className={look({ variant, size, isWide })}
    {...props}
    {...(isBusy && { "aria-disabled": true, type: "button", onClick: undefined })}
  />
);

type ButtonLinkProps = Omit<ComponentProps<"a">, "className"> & Look & { href: string };

/** Looks like a button, loads a new page. Signing in and out need this full load, not a Next.js link. */
export const ButtonLink = ({ variant, size, isWide, ...props }: ButtonLinkProps) => (
  <a className={look({ variant, size, isWide })} {...props} />
);

type PageLinkProps = Omit<ComponentProps<typeof Link>, "className" | "prefetch"> & Look;

/**
 * Looks like a button, opens another page of the dashboard. Never fetched ahead: the API logs who was shown what, so a
 * page is asked for only when someone opens it.
 */
export const PageLink = ({ variant, size, isWide, ...props }: PageLinkProps) => (
  <Link prefetch={false} className={look({ variant, size, isWide })} {...props} />
);
