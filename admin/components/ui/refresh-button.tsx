"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { Button } from "@/components/ui/button";

/** Asks for the page's data again. What was there stays until the new data is here. */
export const RefreshButton = () => {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  return (
    <Button isBusy={isPending} onClick={() => startTransition(() => router.refresh())}>
      {isPending ? "Refreshing…" : "Refresh Page"}
    </Button>
  );
};
