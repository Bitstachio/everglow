"use client";

import { Button, ButtonLink } from "@/components/ui/button";
import { MessageCard } from "@/components/ui/message-card";
import { LOGOUT_PATH } from "@/lib/auth/paths";
import "./globals.css";

/**
 * The last resort, in the place of the root layout when that fails itself. So it uses nothing the layout does but the
 * styles: not its font, and not the chosen theme, which only the server can read. It follows the computer's instead.
 */
const GlobalErrorPage = ({ retry }: { retry: () => void }) => (
  <html lang="en">
    <body className="text-sm antialiased" style={{ fontFamily: "system-ui, sans-serif" }}>
      <title>This Page Didn’t Load · Everglow Admin</title>
      <MessageCard
        title="This Page Didn’t Load"
        description="Something went wrong in the dashboard itself. Try again in a moment."
      >
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" size="large" onClick={() => retry()}>
            Try Again
          </Button>
          <ButtonLink size="large" href={LOGOUT_PATH}>
            Sign Out
          </ButtonLink>
        </div>
      </MessageCard>
    </body>
  </html>
);

export default GlobalErrorPage;
