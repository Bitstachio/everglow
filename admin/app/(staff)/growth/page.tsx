import type { Metadata } from "next";
import { periodFrom } from "@/features/measure/period";
import { GrowthScreen } from "@/features/measure/screens/growth";
import { requireStaff } from "@/lib/auth/staff";

export const metadata: Metadata = { title: "Growth" };

const GrowthPage = async ({ searchParams }: PageProps<"/growth">) => {
  await requireStaff();
  return <GrowthScreen period={periodFrom((await searchParams).days)} />;
};

export default GrowthPage;
