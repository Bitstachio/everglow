import { navigationFor } from "@/components/shell/navigation";
import { Shell } from "@/components/shell/shell";
import { hasWorkDatabase } from "@/features/work/database";
import { requireStaff } from "@/lib/auth/staff";

/** The shell around every staff page. Each page still calls requireStaff() itself: see the note there. */
const StaffLayout = async ({ children }: LayoutProps<"/">) => {
  const staff = await requireStaff();

  return (
    <Shell account={staff} groups={navigationFor({ isStaff: true, hasTracker: hasWorkDatabase() })}>
      {children}
    </Shell>
  );
};

export default StaffLayout;
