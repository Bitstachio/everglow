import type { Metadata } from "next";
import { periodFrom } from "@/features/measure/period";
import { SafetyScreen } from "@/features/measure/screens/safety";
import { requireStaff } from "@/lib/auth/staff";

export const metadata: Metadata = { title: "Safety" };

const SafetyPage = async ({ searchParams }: PageProps<"/safety">) => {
  await requireStaff();
  return <SafetyScreen period={periodFrom((await searchParams).days)} />;
};

export default SafetyPage;
