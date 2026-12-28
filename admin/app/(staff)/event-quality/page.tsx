import type { Metadata } from "next";
import { periodFrom } from "@/features/measure/period";
import { EventQualityScreen } from "@/features/measure/screens/event-quality";
import { requireStaff } from "@/lib/auth/staff";

export const metadata: Metadata = { title: "Event Quality" };

const EventQualityPage = async ({ searchParams }: PageProps<"/event-quality">) => {
  await requireStaff();
  return <EventQualityScreen period={periodFrom((await searchParams).days)} />;
};

export default EventQualityPage;
