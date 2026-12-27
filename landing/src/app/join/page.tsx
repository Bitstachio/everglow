import { inviteMetadata, InvitePage } from "@/components/sections/invite/invite-page";

/** Invite links: `/join?code=<token>`. */
export const generateMetadata = inviteMetadata;

const JoinPage = () => <InvitePage startsAsInvite />;

export default JoinPage;
