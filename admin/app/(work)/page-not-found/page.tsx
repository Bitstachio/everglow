import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireWork } from "@/features/work/work-access";

export const metadata: Metadata = { title: "Page Not Found" };

/**
 * Stands in for every address that no page has: next.config.ts leads here. Not in (staff), so that people who may use
 * only the tracker also get their own sidebar. No loading.tsx beside it: once that is sent, the answer can't be a 404
 * any more.
 */
const UnknownAddressPage = async () => {
  await requireWork();
  notFound();
};

export default UnknownAddressPage;
