import Link from "next/link";

/** An event's title, leading to its page. Never fetched ahead: opening an event is logged under the moderator's name. */
export const EventLink = ({ id, title }: { id: string; title: string }) => (
  <Link href={`/events/${id}`} prefetch={false} className="font-medium wrap-anywhere hover:underline">
    {title}
  </Link>
);
