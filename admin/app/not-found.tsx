import type { Metadata } from "next";
import { ButtonLink } from "@/components/ui/button";
import { MessageCard } from "@/components/ui/message-card";

export const metadata: Metadata = { title: "Page Not Found" };

const NotFoundPage = () => (
  <MessageCard title="Page Not Found" description="Nothing lives at this address. It may have moved.">
    <div>
      <ButtonLink variant="primary" size="large" href="/">
        Open Dashboard
      </ButtonLink>
    </div>
  </MessageCard>
);

export default NotFoundPage;
