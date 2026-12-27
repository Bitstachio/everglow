import type { Metadata } from "next";
import { periodFrom } from "@/features/measure/period";
import { BigPictureScreen } from "@/features/measure/screens/big-picture";
import { requireStaff } from "@/lib/auth/staff";

export const metadata: Metadata = { title: "Big Picture" };

const BigPicturePage = async ({ searchParams }: PageProps<"/big-picture">) => {
  await requireStaff();
  return <BigPictureScreen period={periodFrom((await searchParams).days)} />;
};

export default BigPicturePage;
