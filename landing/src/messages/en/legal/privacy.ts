import { mailLink } from "@/lib/contacts";
import type { LegalDocument } from "@/lib/legal-documents";

// Kept general on purpose: say what people need to know, and leave the internals to the docs.
// Each section's `source` names where its facts come from. Change the copy when that source changes.
const privacy: LegalDocument = {
  title: "Privacy policy",
  description: "What Everglow collects, why, who can see it, how long we keep it, and the choices you have.",
  updated: "2026-12-28",
  intro: [
    "This policy explains how Everglow collects, uses, shares and protects personal information when you use the Everglow app and everglow.social.",
    "In short: your photos are for the people in your event. We don't sell your personal information, show ads, track you across apps or use your photos to train AI models. You can delete your account at any time, though we keep some records for safety and legal reasons.",
  ],
  sections: [
    {
      id: "who-we-are",
      source: "docs/moderation.md (intro: launch markets)",
      heading: "Who we are",
      blocks: [
        {
          kind: "p",
          text: `Everglow, based in Toronto, Ontario, Canada, runs the Everglow app and this website. Everglow is offered in Canada and the United States. In this policy, “Everglow”, “we” and “us” refer to Everglow. Our Privacy Officer (the person in charge of protecting personal information) can be reached at ${mailLink("privacy")}.`,
        },
      ],
    },
    {
      id: "what-we-collect",
      source:
        "docs/authentication.md §1; api/prisma/schema.prisma (User, UserDetails, UsernameChange, UserDevice, Event, Photo, Report, UserBlock, EventBan); docs/moderation.md §1, §10; docs/photo-privacy.md (logs); docs/rate-limiting.md; .github/workflows/deploy-landing.yml (website host); infra/auth0 (sign-in); mobile/features/events/lib/photo-location.ts; mobile/features/events/hooks/use-join-scan-screen.ts; mobile/lib/session-cache.ts; mobile/lib/auth0.ts; mobile/features/events/lib/upload-queue-storage.ts; mobile/features/events/lib/event-visits.ts; mobile/features/events/lib/saved-photo-lists.ts; mobile/features/notifications/lib/notes-offer.ts; landing/README.md (waitlist)",
      heading: "What we collect",
      blocks: [
        {
          kind: "list",
          items: [
            "**Your account:** your name, username (and username history), optional profile photo and when you accepted our terms. Our sign-in provider holds your email address and sign-in credentials (or, if you use Sign in with Apple or Google, the account identifier and email they provide).",
            "**Events:** their name, description, date, cover, member list, roles and invite links.",
            "**Photos:** the photos you add, who added them and when.",
            "**Your phone, if you allow notifications:** your notification token, platform, language and time zone so notifications arrive at sensible times.",
            "**Safety records:** reports you send or that involve you, blocks, event bans and account suspensions.",
            "**Technical and security records:** how our servers are used, and records of each photo upload and download, with its time and IP address. We use them to operate, secure and troubleshoot Everglow. Our own server and rate-limiting logs don't include IP addresses. The services that host our website and handle sign-in keep their own logs, which can include your IP address.",
            "**Waitlist and support:** your email address if you join the waitlist on this website, and anything you send when you write to us.",
          ],
        },
        {
          kind: "p",
          text: "Before uploading an event photo, the app strips standard GPS location metadata (EXIF and XMP) where readable. Other details, such as the date and camera model, may stay in the file, and people in the event can save copies.",
        },
        {
          kind: "p",
          text: "The app uses your camera and photo library only when you choose to take, pick or save photos, or scan an invite code. When you choose to paste an invite link in the Join screen, the app checks your clipboard on-device to look for an Everglow invite link; other clipboard text is never sent to our servers. We don't collect your contacts or your phone's live GPS location.",
        },
        {
          kind: "p",
          text: "The app and this website have no third-party ads, analytics tools or cross-app tracking. This website has no sign-in and sets no cookies. The app keeps what it needs on your phone, such as your sign-in, your profile and list of events, photos you viewed or that wait to upload, the list of photos in events you opened (used for up to 48 hours after it last loaded), when you last opened an event, and whether it asked you about notifications. The page where you sign in to the app may use cookies to keep you signed in.",
        },
      ],
    },
    {
      id: "how-we-use-it",
      source: "docs/moderation.md §2–§9; docs/event-quotas.md; docs/usage-numbers.md; docs/notifications.md",
      heading: "How we use it",
      blocks: [
        {
          kind: "p",
          text: "To run Everglow and keep it secure, send notifications you opt into, handle reports and enforce our [terms](/terms), measure aggregate service usage, meet our legal duties, and email you when we launch if you joined the waitlist (you can unsubscribe at any time).",
        },
        {
          kind: "p",
          text: "We don't sell your personal information, share it for targeted advertising, or use your photos to train artificial intelligence or machine learning models.",
        },
      ],
    },
    {
      id: "who-can-see-it",
      source:
        "docs/moderation.md §2, §3, §5–§8; docs/photo-privacy.md; api/src/events/dto/public-invite-response.dto.ts; api/src/moderation/platform/dto",
      heading: "Who can see it",
      blocks: [
        {
          kind: "list",
          items: [
            "**People in the event** see its photos, its details and who is in it. They can save copies of photos to their own devices, and we can't take those copies back.",
            "**Anyone with an invite link** can see the event's name, description, date and organizer's name without signing in, but not its photos or who is in it.",
            "**Organizers** also see most reports about photos and people in their event, but never who sent them. They don't see reports for child safety or an intimate image, or reports about themselves or their own photos.",
            "**Our moderators** review reported content, takedown requests and safety investigations, and can see who reported something. They can also look up account or event details (such as names, members and past reports, but not your email address). Moderators don't browse private events or unreported photos except when needed to locate and remove content identified in a takedown or legal request. We record what they look up and decide in our moderation tools.",
            "**Authorities** get information only [when the law requires it](/law-enforcement). We report apparent [child sexual abuse material](/child-safety) to NCMEC, Cybertip.ca and law enforcement as required by law.",
            "**Business transfers:** if Everglow is involved in a merger, incorporation, acquisition, reorganization or sale of assets, personal information may be transferred as part of that transaction subject to the protections in this policy.",
          ],
        },
      ],
    },
    {
      id: "screening",
      source: "docs/moderation.md §7 (identical copies, the same bytes are refused), §11 (Planned)",
      heading: "Checking photos",
      blocks: [
        {
          kind: "p",
          text: "When we remove a photo for child safety or as a non-consensual intimate image, we keep a digital fingerprint (file hash) to remove identical copies across Everglow and block the same file from being uploaded again. We don't check automatically what other photos show. Later, we may use automated safety tools for that, also through a service provider. We will update this policy before they start.",
        },
      ],
    },
    {
      id: "service-providers",
      source:
        "docs/photo-privacy.md; docs/authentication.md §1; docs/notifications.md; api/render/production.yaml; infra/main.tf (region us-east-1); landing/README.md",
      heading: "Service providers and where it is kept",
      blocks: [
        {
          kind: "p",
          text: `We use trusted service providers for cloud hosting and encrypted file storage, database hosting, user authentication (including Apple and Google sign-in), push notification delivery (Apple, Google and Expo), email delivery and website hosting. They may process information only to provide their services to us under contractual privacy and security safeguards, and must protect it as well as this policy says we do. Email ${mailLink("privacy")} if you want a list of our current categories of service providers.`,
        },
        {
          kind: "p",
          text: "Your information is kept mainly in the United States. If you live in Canada, including Quebec, your information is transferred, stored and processed outside your province and country. While we use contractual and technical safeguards, US courts, law enforcement and national security authorities may be able to access it under US law.",
        },
      ],
    },
    {
      id: "retention",
      source:
        "docs/moderation.md §7 (Retention); docs/account-deletion.md §6a; docs/photos-architecture.md §12; docs/event-quotas.md; docs/notifications.md §5; docs/authentication.md §6; docs/photo-privacy.md (logs)",
      heading: "How long we keep it",
      blocks: [
        {
          kind: "list",
          items: [
            "**Photos:** until you or an organizer delete them or the event closes, usually 3 to 30 days after it opens, as its organizer chose.",
            "**Events:** their details and members stay after closing until an organizer deletes them.",
            "**Your account:** until you delete it.",
            "**Notification tokens:** until you sign out on that device or stop using the app for an extended period.",
            "**Reports and moderation evidence:** generally up to a year after a report is closed. Reported photos and events, and events we are reviewing, are kept until that is decided, even if they were deleted or closed.",
            "**Removed intimate images:** we delete our image copies unless a child-safety report or a legal duty requires keeping them, and keep only a digital fingerprint and request record for up to a year after the report is closed (or as required by law).",
            "**Blocks and bans:** until they are lifted, or the event or account is deleted. A ban can outlast an account (see [Deleting your account](#deleting-your-account)).",
            "**Moderation audit records:** kept without your name for as long as needed to show how safety decisions were made.",
            "**Technical and security logs:** kept for a limited period (generally up to 12 months) for security, abuse prevention and auditing.",
            "**Backups:** we keep copies of our database for up to 14 days, in case something goes wrong. Information you delete can stay in them until they expire. Photos aren't in these copies.",
            "**Waitlist:** until we notify you of launch, you unsubscribe or you ask us to delete your email.",
          ],
        },
        {
          kind: "p",
          text: "We keep records longer when the law, a preservation request or an ongoing safety investigation requires it. A child-safety report is kept for at least a year after we report it to authorities.",
        },
      ],
    },
    {
      id: "deleting-your-account",
      source:
        "docs/account-deletion.md §6a, “No grace period”; docs/authentication.md §6, §10; api/src/users/apple-identity-revocation.service.ts; docs/moderation.md §7, §8",
      heading: "Deleting your account",
      blocks: [
        {
          kind: "p",
          text: `You can delete your account at any time in the app, under You. If you can't use the app, email ${mailLink("privacy")} from the address you sign in with, and we will delete it after verifying your identity. This can't be undone. Your name, username, profile photo, device tokens and sign-in credentials are deleted, and you leave every event. You choose whether photos you added to active events are deleted immediately or stay until those events close, no longer linked to you. An event only you organize passes to another member, or is deleted if nobody else is on it.`,
        },
        {
          kind: "p",
          text: "If you signed in with Apple, we also ask Apple to end Everglow's access. If that doesn't work, we still delete your account, sometimes a little later, and you can remove Everglow in your Apple ID settings. We don't do this for Google: you can end that connection in your Google account settings.",
        },
        { kind: "p", text: "For safety and legal reasons, some records outlive your account:" },
        {
          kind: "list",
          items: [
            "reports by you or about you, with related moderation evidence and technical logs, for the retention periods above;",
            "a hashed (non-plain-text) record of your sign-in identifier. We keep it for everyone for 30 days, so that an old session can't bring the deleted account back. If you were suspended or banned from an event, we keep it for at least a year, so that this still applies if you sign in again with the same Apple or Google account;",
            "de-identified moderation audit records showing how safety decisions were made.",
          ],
        },
      ],
    },
    {
      id: "your-rights",
      source: "docs/moderation.md (intro: PIPEDA, Quebec Law 25); docs/notifications.md §7; EV-62; EV-203 (CCPA/CPRA)",
      heading: "Your choices and rights",
      blocks: [
        {
          kind: "p",
          text: `You can change your profile in the app, and turn notifications off in your phone's settings. You can also ask us for a copy of your personal information, to correct or delete it, or to withdraw consent. Email ${mailLink("privacy")} from the address you sign in with. We may need to verify your identity before acting, and we answer within 30 days (or the timeframe required by applicable law).`,
        },
        {
          kind: "p",
          text: "**In Canada (PIPEDA and Quebec Law 25),** you can complain to the Office of the Privacy Commissioner of Canada or, in Quebec, to the Commission d'accès à l'information. In Quebec, you can also ask for personal information you provided in a commonly used technological format, and ask us to stop disseminating it where applicable.",
        },
        {
          kind: "p",
          text: "**In the United States (California CCPA/CPRA and other applicable state privacy laws),** we do not sell your personal information or share it for cross-context behavioral advertising, and we won't discriminate against you for using your rights. In California, an authorized agent may submit a request on your behalf. If you live in a state that provides a right to appeal (such as Virginia, Colorado, Connecticut, Texas or Oregon), you can appeal a denied request by replying to our decision email with Privacy Appeal in the subject line.",
        },
      ],
    },
    {
      id: "children",
      source: "docs/moderation.md §10 (the minimum age)",
      heading: "Age",
      blocks: [
        {
          kind: "p",
          text: `Everglow is for people aged 16 and over, and we don't knowingly collect personal information from anyone under 16. If you think someone under 16 has an account, email ${mailLink("privacy")} and we will promptly delete it.`,
        },
      ],
    },
    {
      id: "security",
      source: "docs/photo-privacy.md (The layers); docs/incident-register.md",
      heading: "How we protect it",
      blocks: [
        {
          kind: "p",
          text: "We protect your information with encryption in transit and at rest, strict access controls and audit logging designed to prevent unauthorized access to your photos. Our photo storage is set up so that staff can't browse it. However, no method of transmission or storage is 100% secure, and we cannot guarantee absolute security. If a security incident creates a real risk of significant harm or triggers legal notice duties, we will notify affected users and regulators as required by law.",
        },
      ],
    },
    {
      id: "changes",
      source: "docs/moderation.md §10 (versioned acceptance)",
      heading: "Changes to this policy",
      blocks: [
        {
          kind: "p",
          text: "When we update this policy, we post the revised version here with a new date. For material changes, we notify you in advance (such as in the app or by email) and ask for renewed consent where required by law.",
        },
      ],
    },
    {
      id: "contact",
      source: "landing/src/lib/contacts.ts",
      heading: "Contact",
      blocks: [
        {
          kind: "p",
          text: `Privacy Officer and data requests: ${mailLink("privacy")}. Child safety and intimate-image takedowns: ${mailLink("safety")}. Law enforcement and legal requests: ${mailLink("legal")}. Anything else: ${mailLink("hello")}.`,
        },
      ],
    },
  ],
};

export default privacy;
