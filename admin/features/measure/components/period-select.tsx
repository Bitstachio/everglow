"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import { Icon } from "@/components/ui/icon";
import { periodFrom, PERIODS } from "@/features/measure/period";

/** The days that the whole page covers. They are in the address, so Back, a reload and a shared link keep them. */
export const PeriodSelect = () => {
  const router = useRouter();
  const pathname = usePathname();
  const { days } = periodFrom(useSearchParams().get("days") ?? undefined);
  const [isPending, startTransition] = useTransition();

  return (
    <span className="relative inline-flex items-center">
      <select
        aria-label="Period"
        aria-busy={isPending}
        disabled={isPending}
        value={days}
        onChange={(event) => startTransition(() => router.push(`${pathname}?days=${event.target.value}`))}
        className="h-8 cursor-pointer appearance-none rounded-control border border-gray-400 bg-background pr-8 pl-3 font-medium hover:bg-gray-100 disabled:cursor-not-allowed disabled:bg-gray-100 disabled:text-gray-900 pointer-coarse:h-11"
      >
        {PERIODS.map((period) => (
          <option key={period} value={period}>
            Last {period} Days
          </option>
        ))}
      </select>
      <span className="pointer-events-none absolute right-2.5">
        <Icon name="chevron" />
      </span>
    </span>
  );
};
