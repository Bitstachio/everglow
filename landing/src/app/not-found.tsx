import { inviteMetadata, InvitePage } from "@/components/sections/invite/invite-page";

/**
 * The page for every address without a file of its own. Invite links used to be
 * `/join/<token>`, which GitHub Pages answers with this page and a 404, so it
 * is still the invite page for those. Chat apps show no preview for a 404.
 */
export const generateMetadata = inviteMetadata;

export default InvitePage;
