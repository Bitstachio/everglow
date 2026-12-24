import type { Metadata } from "next";
import { ButtonLink } from "@/components/ui/button";
import { MessageCard } from "@/components/ui/message-card";
import { LOGIN_PATH, safeReturnTo } from "@/lib/auth/paths";

export const metadata: Metadata = { title: "Sign In" };

const notices = {
  ended: "Your session ended. Sign in again to carry on.",
  failed: "Sign-in didn’t finish. Try again.",
};

/** Always waits for a click, even with a session: sending people on by itself could loop. */
const SignInPage = async ({ searchParams }: PageProps<"/sign-in">) => {
  const { notice, returnTo } = await searchParams;
  const message = notice === "ended" || notice === "failed" ? notices[notice] : null;

  return (
    <MessageCard title="Sign In" description="Use the Google account you use in the Everglow app.">
      {message && <p role="status">{message}</p>}
      <ButtonLink
        variant="primary"
        size="large"
        href={`${LOGIN_PATH}?${new URLSearchParams({ returnTo: safeReturnTo(returnTo) })}`}
      >
        Continue with Google
      </ButtonLink>
      <p className="text-[13px] leading-4.5 text-gray-900">
        For Everglow staff only. Everything you do here is recorded.
      </p>
    </MessageCard>
  );
};

export default SignInPage;
