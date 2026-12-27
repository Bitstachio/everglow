import type { Metadata } from "next";
import { periodFrom } from "@/features/measure/period";
import { PlansScreen } from "@/features/measure/screens/plans";
import { requireStaff } from "@/lib/auth/staff";

export const metadata: Metadata = { title: "Plans and Storage" };

const PlansPage = async ({ searchParams }: PageProps<"/plans">) => {
  await requireStaff();
  return <PlansScreen period={periodFrom((await searchParams).days)} />;
};

export default PlansPage;
