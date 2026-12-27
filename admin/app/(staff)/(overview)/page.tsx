import type { Metadata } from "next";
import { periodFrom } from "@/features/measure/period";
import { OverviewScreen } from "@/features/measure/screens/overview";
import { requireStaff } from "@/lib/auth/staff";

export const metadata: Metadata = { title: "Overview" };

const OverviewPage = async ({ searchParams }: PageProps<"/">) => {
  await requireStaff();
  return <OverviewScreen period={periodFrom((await searchParams).days)} />;
};

export default OverviewPage;
