import { AllActivitySkeleton, HeaderSkeleton } from "@/features/work/issue-skeletons";

const ActivityLoading = () => (
  <>
    <HeaderSkeleton />
    <AllActivitySkeleton />
  </>
);

export default ActivityLoading;
