import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ButtonLink } from "@/components/ui/button";
import { MessageCard } from "@/components/ui/message-card";
import { getAuth0 } from "@/lib/auth/auth0";
import { LOGOUT_PATH, NO_ACCESS_PATH, signInUrl } from "@/lib/auth/paths";
import { getWorkAccess } from "@/features/work/work-access";
import { getAccess } from "@/lib/auth/staff";

export const metadata: Metadata = { title: "No Access" };

const messages = {
  suspended: {
    title: "You Don’t Have Access",
    text: "but this account is suspended. If that’s wrong, ask whoever runs Everglow.",
  },
  "not-staff": {
    title: "You Don’t Have Access",
    text: "but this account isn’t a moderator. If it should be, ask whoever runs Everglow to add it.",
  },
  /** Not staff, and the tracker can't say whether it knows them. */
  unsure: {
    title: "Your Access Couldn’t Be Checked",
    text: "and this account isn’t a moderator. If you use the issue tracker, it can’t be reached right now. Try again in a moment.",
  },
};

/**
 * Where every page sends someone it refuses. It asks again, so it is never shown to someone who does have access, and
 * people who may use only the issue tracker go on to it from here.
 */
const NoAccessPage = async () => {
  const access = await getAccess();
  if (access.status === "staff") redirect("/");
  if (access.status === "signed-out") redirect(signInUrl({ notice: "ended" }));

  // Also for a suspended account: it doesn't get in, and asking is what stops its agents.
  const work = await getWorkAccess();
  if (work.status === "in") redirect("/issues");
  const isUnsure = work.status === "down" && work.reason === "UNAVAILABLE";

  const { title, text } = messages[isUnsure ? "unsure" : access.reason];
  const email = (await getAuth0().getSession())?.user.email;

  return (
    <MessageCard title={title} description={`You’re signed in${email ? ` as ${email}` : ""}, ${text}`}>
      <p className="text-gray-900">To use another account, sign out first.</p>
      <div className="flex flex-wrap gap-2">
        {isUnsure && (
          <ButtonLink variant="primary" size="large" href={NO_ACCESS_PATH}>
            Try Again
          </ButtonLink>
        )}
        <ButtonLink variant={isUnsure ? "secondary" : "primary"} size="large" href={LOGOUT_PATH}>
          Sign Out
        </ButtonLink>
      </div>
    </MessageCard>
  );
};

export default NoAccessPage;
