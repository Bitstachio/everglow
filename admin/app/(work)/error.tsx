"use client";

import { EmptyState } from "@/components/ui/empty-state";
import { RetryButton } from "@/components/ui/retry-button";
import { DraftKept } from "@/components/ui/draft-kept";
import { describeLoadError } from "@/lib/api/too-many-requests";

type ErrorPageProps = { error: Error; retry: () => void };

/** A tracker page that can't be shown, because the tracker or the Everglow API stopped answering. The sidebar stays. */
const WorkErrorPage = ({ error, retry }: ErrorPageProps) => (
  <>
    <EmptyState
      heading="h1"
      title="This Page Didn’t Load"
      description={describeLoadError(
        error,
        "The issue tracker didn’t answer the way it should. Try again in a moment.",
      )}
    >
      <RetryButton variant="primary" retry={retry} />
    </EmptyState>
    <DraftKept />
  </>
);

export default WorkErrorPage;
