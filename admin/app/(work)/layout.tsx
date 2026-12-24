import { navigationFor } from "@/components/shell/navigation";
import { Shell } from "@/components/shell/shell";
import { hasWorkDatabase } from "@/features/work/database";
import { requireWork } from "@/features/work/work-access";

/** Outside the (staff) group, because its layout lets in staff only. Each page still calls requireWork() itself. */
const WorkLayout = async ({ children }: LayoutProps<"/">) => {
  const { account } = await requireWork();

  return (
    <Shell account={account} groups={navigationFor({ isStaff: account.role !== null, hasTracker: hasWorkDatabase() })}>
      {children}
    </Shell>
  );
};

export default WorkLayout;
