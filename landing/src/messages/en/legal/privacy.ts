import { mailLink } from "@/lib/contacts";
import type { LegalDocument } from "@/lib/legal-documents";

// Kept general on purpose: say what people need to know, and leave the internals to the docs.
// Each section's `source` names where its facts come from. Change the copy when that source changes.
const privacy: LegalDocument = {
  title: "Privacy policy",
  description: "What Everglow collects, why, who can see it, how long we keep it, and the choices you have.",
  updated: "2026-12-23",
  intro: [
    "This policy covers the Everglow app and this website. Some of our other pages call an event a “roll”.",
    "In short: your photos are for the people in your event. We don't sell your information, show ads or track you. You can delete your account at any time, but we keep some records for safety.",
  ],
  sections: [
    {
      id: "who-we-are",
      source: "docs/moderation.md (intro: launch markets)",
      heading: "Who we are",
      blocks: [
        {
          kind: "p",
          text: "“Everglow”, “we” and “us” mean the company that offers the app in Canada and the United States and runs this website.",
          pending:
            "Add the legal entity's name and postal address, and the title of the person in charge of the protection of personal information (Quebec Law 25).",
        },
      ],
    },
    {
      id: "what-we-collect",
      source:
        "docs/authentication.md §1; api/prisma/schema.prisma (User, UserDetails, UsernameChange, UserDevice, Event, Photo, Report, UserBlock, EventBan); docs/moderation.md §1, §10; docs/photo-privacy.md; mobile/docs/photo-uploads.md; landing/README.md (waitlist)",
      heading: "What we collect",
      blocks: [
        {
          kind: "list",
          items: [
            "**Your account:** your name, usernames, profile photo and when you accepted our terms. Our sign-in provider holds your email address and any password.",
            "**Events:** their name, description, date and cover, and who is in them.",
            "**Photos:** the photos you add, who added them and when.",
            "**Your phone, if you allow notifications:** what we need to send them, including its language and time zone.",
            "**Safety records:** reports, blocks, bans and suspensions.",
            "**Technical records:** how our service is used, including the IP address behind each photo upload and download.",
            "**Waitlist:** your email address, if you join it on this website.",
          ],
        },
        {
          kind: "p",
          text: "The app takes out the location your camera saved in a photo before uploading it. Other details, such as the date and the camera, stay in the file, which people in the event can save.",
        },
        {
          kind: "p",
          text: "The app uses your camera and photo library only when you choose to. It doesn't collect your contacts or your phone's location. The app and this website have no ads, analytics tools or tracking by other companies.",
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
          text: "To run Everglow and keep it secure, send notifications, handle reports and enforce our [terms](/terms), count how much Everglow is used, meet our legal duties, and email the waitlist when we launch.",
        },
        {
          kind: "p",
          text: "We don't share your information for advertising or use your photos to train AI models.",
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
            "**People in the event** see its photos, its details and who is in it. They can save photos, and we can't take those copies back.",
            "**Anyone with an invite link** can see the event's name, description, date and organizer's name without signing in, but not its photos or who is in it.",
            "**Organizers (hosts)** also see most reports about photos and people in their event, but never who sent them.",
            "**Our moderators** can look at reported content and see who reported it. They can also look up any account or event and see details such as names, members and past reports, but not your email address or photos that nobody reported. We record what they look at.",
            "**Authorities** get information only [when the law requires it](/law-enforcement). We report [child sexual abuse material](/child-safety) to them.",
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
          text: "When we remove a photo for child safety or as an intimate image, we also remove the same file from other events, and refuse it if someone adds it again. We don't check automatically what other photos show, and we will update this policy before that changes.",
        },
      ],
    },
    {
      id: "service-providers",
      source:
        "docs/photo-privacy.md; docs/authentication.md §1; docs/notifications.md; api/copilot/api/manifest.yml; infra/main.tf (region us-east-1); landing/README.md",
      heading: "Service providers and where it is kept",
      blocks: [
        {
          kind: "p",
          text: "These companies process information for us: Amazon Web Services (servers and photos), our database host, Auth0 (sign-in), Apple and Google (sign-in and notifications), Expo (notifications), Vercel (our moderators' dashboard), Resend and Cloudflare (waitlist) and GitHub (this website). They may use it only for that, and must protect it as well as this policy says we do.",
          pending:
            "Name the database host, and confirm that an agreement with each provider supports the last sentence (App Store guideline 5.1.1 asks for it).",
        },
        {
          kind: "p",
          text: "Your information is kept in the United States. If you live in Canada, that is outside your province and country, and US courts and authorities may be able to get it under their laws.",
          pending:
            "Confirm every provider's region, and that the privacy impact assessment Quebec Law 25 asks for before information leaves Quebec is done.",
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
            "**Photos:** until you delete them or the event closes, usually 3 to 30 days after it opens, as its organizer chose.",
            "**Events:** their details and members stay after closing, until an organizer deletes them.",
            "**Your account:** until you delete it.",
            "**Notification details:** until you sign out on that phone or stop using the app for some months.",
            "**Reports, and copies of what was reported:** up to a year after the report is closed. Reported photos and events, and events we are reviewing, are kept until that is decided, even if they were deleted or closed.",
            "**Removed intimate images:** we delete our copies, unless a child-safety report or a legal duty needs one, and keep a digital fingerprint for up to a year after the report is closed.",
            "**Blocks and bans:** until they are lifted, or the event or account is deleted. A ban can outlast an account (see [Deleting your account](#deleting-your-account)).",
            "**What our moderators did:** no end date yet. This record doesn't hold your name.",
            "**Technical records:** up to 90 days for server logs, and a year for records of photo uploads and downloads.",
            "**Waitlist:** until we send the launch email or you ask us to remove you.",
          ],
          pending: "All periods are waiting for the legal review (EV-62), and the waitlist's is not set yet.",
        },
        {
          kind: "p",
          text: "We keep records longer when the law or the authorities require it. A child-safety report is kept for at least a year after we send it to them.",
        },
      ],
    },
    {
      id: "deleting-your-account",
      source: "docs/account-deletion.md §6a, “No grace period”; docs/authentication.md §6; docs/moderation.md §7, §8",
      heading: "Deleting your account",
      blocks: [
        {
          kind: "p",
          text: "You can delete your account in the app. This can't be undone. Your name, username and profile photo are deleted, and you leave every event. You choose whether your photos are deleted too, or stay until their events close, no longer linked to you. An event only you organize passes to another member, or is deleted if there is none.",
        },
        { kind: "p", text: "For safety and legal reasons, some records outlive your account:" },
        {
          kind: "list",
          items: [
            "reports by you or about you, with copies of the photos they are about, and technical records, for the times above;",
            "a coded record of the sign-in you used, for 30 days, or at least a year if you were suspended or banned from an event, so that this still applies if you come back;",
            "a record of what our moderators did, without your name.",
          ],
          pending: "The record of what moderators did has no end date yet; it needs one from the legal review (EV-62).",
        },
      ],
    },
    {
      id: "your-rights",
      source: "docs/moderation.md (intro: PIPEDA, Quebec Law 25); EV-62; EV-203 (CCPA/CPRA)",
      heading: "Your choices and rights",
      blocks: [
        {
          kind: "p",
          text: `You can change your profile in the app. You can also ask us for a copy of your information, to correct or delete it, or to stop using it where you gave consent. Email ${mailLink("privacy")} from the address you sign in with. We may need to confirm it is you. We answer within 30 days.`,
          pending: "Confirm the identity check and the response time with the lawyer.",
        },
        {
          kind: "p",
          text: "**In Canada,** you can complain to the Office of the Privacy Commissioner of Canada or, in Quebec, to the Commission d'accès à l'information. In Quebec you can also ask for your information in a commonly used digital format, and ask us to stop spreading it.",
        },
        {
          kind: "p",
          text: "**In California,** someone you authorise can ask for you, and we won't treat you differently for using your rights.",
          pending:
            "Confirm whether the CCPA applies at launch (revenue and user thresholds). If it does, it asks for more.",
        },
      ],
    },
    {
      id: "children",
      source: "docs/moderation.md §10 (the minimum age is not decided)",
      heading: "Children",
      pending: "Placeholder until the minimum age is decided with the lawyer.",
      blocks: [
        {
          kind: "p",
          text: `Placeholder: the minimum age is not decided yet. Everglow is not meant for children under 13, and we don't knowingly collect their information. In Quebec, a parent's consent is needed under 14. If you think a child under the minimum age has an account, email ${mailLink("privacy")} and we will delete it.`,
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
          text: "Photos are stored encrypted, and our storage is set up so that staff can't browse them. If your information is exposed, we tell you and the regulators when the law requires it.",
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
          text: "When we change this policy, we post it here with a new date. We ask for your consent again where the law requires it.",
          pending: "Decide how people are told about important changes, for example with a notice in the app.",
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
          text: `Privacy: ${mailLink("privacy")}. Child safety and takedown requests: ${mailLink("safety")}. Law enforcement: ${mailLink("legal")}. Anything else: ${mailLink("hello")}.`,
        },
      ],
    },
  ],
};

export default privacy;
