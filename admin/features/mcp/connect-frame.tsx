import type { ReactNode } from "react";
import { PageHeader } from "@/components/ui/page-header";
import { AGENTS_PATH } from "@/features/mcp/agents-view";

/** The page around the form, which is there before the form is. */
export const ConnectFrame = ({ children }: { children: ReactNode }) => (
  <>
    <PageHeader
      back={{ href: AGENTS_PATH, label: "Agents" }}
      title="Connect an Agent"
      description="It gets a key of its own, which works for issues and for nothing else."
    />
    <div className="max-w-180">{children}</div>
  </>
);
