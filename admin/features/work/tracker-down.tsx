import { EmptyState } from "@/components/ui/empty-state";
import { ButtonLink } from "@/components/ui/button";
import { DraftKept } from "@/components/ui/draft-kept";

const words = {
  NOT_CONFIGURED: {
    title: "The Issue Tracker Isn’t Set Up",
    description: "It needs a database of its own, and this dashboard has none. Everything else works without it.",
  },
  UNAVAILABLE: {
    title: "The Issue Tracker Can’t Be Reached",
    description: "Its database didn’t answer. Try again in a moment. The rest of the dashboard isn’t affected.",
  },
  NEW_ROLE: {
    title: "The Issue Tracker Isn’t Open to You Yet",
    description: "Your role in Everglow is newer than this dashboard. Ask whoever runs Everglow to update it.",
  },
};

/** In the place of a tracker page, while the tracker can't answer. */
export const TrackerDown = ({ reason, path }: { reason: keyof typeof words; /** This page. */ path: string }) => (
  <>
    <EmptyState heading="h1" {...words[reason]}>
      {reason === "UNAVAILABLE" && (
        <ButtonLink variant="primary" href={path}>
          Try Again
        </ButtonLink>
      )}
    </EmptyState>
    <DraftKept />
  </>
);
