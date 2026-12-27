import type { Metadata } from "next";
import { CONNECT_PATH } from "@/features/mcp/agents-view";
import { ConnectForm } from "@/features/mcp/connect-form";
import { ConnectFrame } from "@/features/mcp/connect-frame";
import { TrackerDown } from "@/features/work/tracker-down";
import { requireWork } from "@/features/work/work-access";
import { MCP_PATH } from "@/lib/auth/paths";
import { getEnv } from "@/lib/env";

export const metadata: Metadata = { title: "Connect an Agent" };

const ConnectAgentPage = async () => {
  const work = await requireWork();
  if (work.status === "down") return <TrackerDown reason={work.reason} path={CONNECT_PATH} />;

  return (
    <ConnectFrame>
      <ConnectForm address={new URL(MCP_PATH, getEnv().APP_BASE_URL).toString()} memberId={work.actor.id} />
    </ConnectFrame>
  );
};

export default ConnectAgentPage;
