import { ConnectFrame } from "@/features/mcp/connect-frame";
import { CardSkeleton } from "@/features/work/card-skeleton";

const ConnectLoading = () => (
  <ConnectFrame>
    <CardSkeleton
      title="What It May Do"
      lines={["w-20", "h-9! w-3/4", "w-24", "h-10! w-full", "w-20", "h-16! w-full", "h-16! w-full", "h-10! w-full"]}
    />
  </ConnectFrame>
);

export default ConnectLoading;
