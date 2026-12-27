"use client";

import { EmptyState } from "@/components/ui/empty-state";
import { RetryButton } from "@/components/ui/retry-button";
import { describeLoadError } from "@/lib/api/too-many-requests";

type ErrorPageProps = { error: Error; retry: () => void };

/** A page of the dashboard that can't be shown, most often because the API is down or slow. The sidebar stays. */
const StaffErrorPage = ({ error, retry }: ErrorPageProps) => (
  <EmptyState
    heading="h1"
    title="This Page Didn’t Load"
    description={describeLoadError(error, "Everglow didn’t answer the way it should. Try again in a moment.")}
  >
    <RetryButton variant="primary" retry={retry} />
  </EmptyState>
);

export default StaffErrorPage;
