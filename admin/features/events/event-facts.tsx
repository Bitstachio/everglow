import { Card } from "@/components/ui/card";
import { CopyId } from "@/components/ui/copy-id";
import { DetailsList } from "@/components/ui/details-list";
import { AccountLink } from "@/features/accounts/account-link";
import type { EventDetail } from "@/lib/api/events";

const MOST_ORGANIZERS = 5;

const Organizers = ({ organizers }: Pick<EventDetail, "organizers">) => {
  return (
    <ul className="flex flex-col gap-1">
      {organizers.slice(0, MOST_ORGANIZERS).map(({ userId, name }) => (
        <li key={userId}>
          <AccountLink id={userId} name={name} />
        </li>
      ))}
      {organizers.length > MOST_ORGANIZERS && <li className="text-gray-900">And more, among the members</li>}
    </ul>
  );
};

export const EventFacts = ({ event }: { event: EventDetail }) => (
  <Card title="Event">
    <DetailsList
      details={[
        { label: "Event ID", value: <CopyId id={event.id} of="Event" /> },
        // One is already in the header.
        ...(event.organizers.length > 1 ? [{ label: "Organizers", value: <Organizers {...event} /> }] : []),
      ]}
    />
  </Card>
);
