import { CardSkeleton } from "@/features/work/card-skeleton";
import { IssueColumns } from "@/features/work/issue-columns";
import { HeaderSkeleton } from "@/features/work/issue-skeletons";

const field = ["w-20", "h-10! w-full"];

const NewIssueLoading = () => (
  <>
    <HeaderSkeleton />
    <IssueColumns
      main={<CardSkeleton title="What It Is About" lines={[...field, ...field, "w-24", "h-72! w-full"]} />}
      side={<CardSkeleton title="Details" lines={[...field, ...field, ...field, ...field, ...field]} />}
    />
  </>
);

export default NewIssueLoading;
