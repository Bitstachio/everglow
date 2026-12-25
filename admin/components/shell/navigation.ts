import type { IconName } from "@/components/ui/icon";

export type NavItem = { label: string; href: string; icon: IconName };
export type NavGroup = { label: string | null; items: NavItem[] };

/** The only group someone with Work Only access sees. */
const WORK = "Work";

/**
 * The sidebar, in its final order. Add a page here in the change that builds it, never before: a group with no pages
 * isn't shown, so nothing in the sidebar leads nowhere.
 */
export const navigation: NavGroup[] = [
  {
    label: null,
    items: [
      { label: "Overview", href: "/", icon: "overview" },
      { label: "Big Picture", href: "/big-picture", icon: "target" },
    ],
  },
  { label: "Review", items: [{ label: "Reports", href: "/reports", icon: "reports" }] },
  {
    label: "Manage",
    items: [
      { label: "Accounts", href: "/accounts", icon: "accounts" },
      { label: "Events", href: "/events", icon: "events" },
    ],
  },
  {
    label: "Measure",
    items: [
      { label: "Growth", href: "/growth", icon: "growth" },
      { label: "Event Quality", href: "/event-quality", icon: "star" },
      { label: "Plans and Storage", href: "/plans", icon: "storage" },
      { label: "Safety", href: "/safety", icon: "shield" },
      { label: "App Health", href: "/app-health", icon: "pulse" },
    ],
  },
  { label: "Record", items: [{ label: "Audit Log", href: "/audit-log", icon: "audit" }] },
  {
    label: WORK,
    items: [
      { label: "Issues", href: "/issues", icon: "issues" },
      { label: "Agents", href: "/agents", icon: "agent" },
    ],
  },
];

/**
 * What this person's sidebar shows. For clarity only: each page decides by itself who may open it. Without a database
 * for the tracker there is nothing behind its links, so they go too.
 */
export const navigationFor = ({ isStaff, hasTracker }: { isStaff: boolean; hasTracker: boolean }) =>
  navigation.filter(({ label }) => (label === WORK ? hasTracker : isStaff));

/** A page inside a section, such as one report, keeps its section marked. */
export const isCurrent = (href: string, pathname: string) =>
  href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
