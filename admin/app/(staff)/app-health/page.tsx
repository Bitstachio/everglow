import type { Metadata } from "next";
import { AppHealthScreen } from "@/features/measure/screens/app-health";
import { requireStaff } from "@/lib/auth/staff";

export const metadata: Metadata = { title: "App Health" };

const AppHealthPage = async () => {
  await requireStaff();
  return <AppHealthScreen />;
};

export default AppHealthPage;
