import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { AccountLink } from "@/features/accounts/account-link";
import { EventActions } from "@/features/events/event-actions";
import { EventBadges } from "@/features/events/event-badges";
import { EventCapacity } from "@/features/events/event-capacity";
import { coverRemovalOf, restorationOf, reviewEndOf, suspensionOf, titleEditOf } from "@/features/events/event-changes";
import { EventContent } from "@/features/events/event-content";
import { EventDay } from "@/features/events/event-day";
import { EventFacts } from "@/features/events/event-facts";
import { EventMembers } from "@/features/events/event-members";
import { EventNotes } from "@/features/events/event-notes";
import { EventSchedule } from "@/features/events/event-schedule";
import { getEvent, isDecidable } from "@/lib/api/events";
import { orNotFound } from "@/lib/api/or-not-found";
import { requireStaff } from "@/lib/auth/staff";
import { readId } from "@/lib/read-id";
import { serverNow } from "@/lib/time";

/** For the changes, which run as this page's own actions: the API gets 30 seconds to make one. */
export const maxDuration = 60;

// Not the event's title: a title stays in the browser's history.
export const metadata: Metadata = { title: "Event" };

const EventPage = async ({ params }: PageProps<"/events/[eventId]">) => {
  await requireStaff();
  const eventId = readId((await params).eventId);
  const event = eventId && (await orNotFound(getEvent(eventId)));
  if (!event) notFound();
  const [organizer] = event.organizers;
  const now = serverNow();

  return (
    <>
      <PageHeader
        back={{ href: "/events", label: "Events" }}
        title={event.title}
        description={
          <>
            {organizer ? (
              <>
                Organized by <AccountLink id={organizer.userId} name={organizer.name} />
              </>
            ) : (
              "Nobody organizes it"
            )}
            {" · "}Created <EventDay at={event.createdAt} timeZone={event.timezone} />
            {event.plan === "FREE" && " · Free plan"}
          </>
        }
        actions={
          isDecidable(event) ? (
            <EventActions
              key={event.id}
              eventId={event.id}
              title={event.title}
              shown={event}
              suspension={suspensionOf(event)}
              restoration={restorationOf(event, now)}
              reviewEnd={reviewEndOf(event)}
            >
              <EventBadges {...event} />
            </EventActions>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <EventBadges {...event} />
            </div>
          )
        }
      />
      <EventNotes event={event} />
      <div className="flex flex-wrap items-start gap-6">
        <div className="flex min-w-0 flex-[999_1_520px] flex-col gap-6">
          <EventCapacity event={event} />
          <EventMembers event={event} />
        </div>
        <div className="flex min-w-0 flex-[1_1_300px] flex-col gap-6">
          {isDecidable(event) && (
            <EventContent
              key={event.id}
              eventId={event.id}
              title={event.title}
              coverVersion={event.coverVersion}
              titleEdit={titleEditOf(event)}
              coverRemoval={coverRemovalOf(event)}
            />
          )}
          <EventFacts event={event} />
          <EventSchedule event={event} now={now} />
          <Card title="Photos">
            <p className="text-pretty text-gray-900">
              Staff can’t browse them. A reported photo opens only from its report.
            </p>
          </Card>
        </div>
      </div>
    </>
  );
};

export default EventPage;
