import { Card } from "@/components/ui/card";
import { formatMembers } from "@/features/events/describe-event";
import type { EventDetail } from "@/lib/api/events";
import { formatStorage } from "@/lib/storage";

type UsageProps = {
  label: string;
  /** Such as "28 of 30". */
  amount: string;
  /** From 0 to 1, or null when there is no limit. */
  share: number | null;
};

/** How much of one limit is used. The bar only repeats what the words say. */
const Usage = ({ label, amount, share }: UsageProps) => (
  <div className="flex flex-col gap-2">
    <dt>{label}</dt>
    <dd className="contents">
      <span className="-mt-7 self-end text-gray-900 tabular-nums">{amount}</span>
      {share !== null && (
        <span aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-gray-200 keeps-color">
          <span
            className={`block h-full rounded-full keeps-color ${share >= 0.9 ? "bg-amber-900" : "bg-gray-1000"}`}
            style={{ width: `${Math.min(share, 1) * 100}%` }}
          />
        </span>
      )}
    </dd>
  </div>
);

export const EventCapacity = ({ event: { limits, usage } }: { event: EventDetail }) => (
  <Card title="Capacity" description="Its plan’s limits, with anything extra it was given.">
    <dl className="flex flex-col gap-5">
      <Usage
        label="Members"
        amount={limits.members === null ? `${formatMembers(usage, limits)}, no limit` : formatMembers(usage, limits)}
        share={limits.members && usage.members / limits.members}
      />
      <Usage
        label="Storage"
        amount={`${formatStorage(usage.storageBytes, limits.storageBytes)}${limits.storageBytes === null ? ", no limit" : ""}`}
        share={limits.storageBytes === null ? null : Number(usage.storageBytes) / Number(limits.storageBytes)}
      />
    </dl>
  </Card>
);
