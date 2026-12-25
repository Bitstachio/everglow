import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import type { Refusal } from "@/features/work/refusals";

type RefusalDialogProps = {
  title: string;
  /** The issue that stays as it was. */
  about: string;
  refusal: Refusal;
  onClose: () => void;
};

/** For a change made by one press, which has no form to say it in. */
export const RefusalDialog = ({ title, about, refusal, onClose }: RefusalDialogProps) => {
  const router = useRouter();
  const reload = () => {
    router.refresh();
    onClose();
  };

  return (
    <Dialog
      title={title}
      about={about}
      onClose={onClose}
      footer={
        <>
          <Button size="large" onClick={onClose}>
            Close
          </Button>
          {refusal.next !== "stop" && (
            <Button size="large" variant="primary" onClick={reload}>
              Reload Page
            </Button>
          )}
        </>
      }
    >
      <p className="text-base text-pretty">{refusal.message}</p>
    </Dialog>
  );
};
