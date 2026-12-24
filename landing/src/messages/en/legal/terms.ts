import { mailLink } from "@/lib/contacts";
import type { LegalDocument } from "@/lib/legal-documents";

// Each section's `source` names where its facts come from. Change the copy when that source changes.
const terms: LegalDocument = {
  title: "Terms of use",
  description: "The agreement between you and Everglow, including what is not allowed and what we do about it.",
  updated: "2026-12-23",
  intro: [
    "These terms are the agreement between you and Everglow. By creating an account or using the app, you agree to them, and to our [privacy policy](/privacy).",
  ],
  sections: [
    {
      id: "who-we-are",
      source: "docs/moderation.md (intro: launch markets)",
      heading: "Who we are",
      blocks: [
        {
          kind: "p",
          text: "Everglow is offered in Canada and the United States. “Everglow”, “we” and “us” mean the people who run the app.",
          pending: "Add the legal name and postal address of whoever runs Everglow.",
        },
      ],
    },
    {
      id: "age",
      source: "docs/moderation.md §10 (the minimum age)",
      heading: "Who can use Everglow",
      blocks: [
        {
          kind: "p",
          text: "You must be at least 16 to use Everglow.",
        },
      ],
    },
    {
      id: "your-account",
      source: "mobile/features/profile/legal-content.ts (Your account)",
      heading: "Your account",
      blocks: [
        {
          kind: "p",
          text: "Give accurate information when you create an account, and keep your sign-in secure. You are responsible for what happens under your account. You can delete it at any time in the app.",
        },
      ],
    },
    {
      id: "events",
      source:
        "docs/event-quotas.md (Free); docs/moderation.md §6 (invite links, removing a member); docs/photos-architecture.md §9, §12",
      heading: "Events, organizers and invitations",
      blocks: [
        {
          kind: "list",
          items: [
            "An organizer creates an event and shares its invite link or code. Anyone with the link can join until the event closes, so share it only with people you trust.",
            "Organizers can remove people from their event, with or without the photos they added, and stop them from joining again. They can make another member an organizer.",
            "When you join an event you can see the photos in it, and the other people in it can see the photos you add. They can save copies to their phones, and we can't take those copies back.",
            "An event stays open for the length the organizer chose, or until an organizer closes it. Then no more photos can be added, and **its photos are removed**. Save the ones you want before it closes.",
            "The plan's limits, such as how many events you can have open and how much room each has, are shown in the app and may change.",
          ],
        },
      ],
    },
    {
      id: "your-content",
      source: "mobile/features/profile/legal-content.ts (Your content); docs/moderation.md §7 (Evidence)",
      heading: "Your photos",
      blocks: [
        {
          kind: "p",
          text: "You keep ownership of the photos you add. You give Everglow permission to store them, make previews of them, show them to the people in the event you added them to, and keep a copy of a reported photo for as long as our [privacy policy](/privacy#retention) says. This permission ends when the photo is removed, except for those copies.",
        },
        {
          kind: "p",
          text: "Only add photos you have the right to share, and of people who would be fine with being shared in that event.",
        },
      ],
    },
    {
      id: "not-allowed",
      source: "docs/moderation.md (intro: guideline 1.2), §2 (Reasons), §10",
      heading: "What is not allowed",
      blocks: [
        {
          kind: "p",
          text: "**We have no tolerance for objectionable content or abusive users.** Don't use Everglow to add, share or ask for:",
        },
        {
          kind: "list",
          items: [
            "**Child sexual abuse or exploitation.** Any image or content that sexualises a minor, and any attempt to groom, exploit or endanger a child. We remove it, suspend the account, and report it to the National Center for Missing & Exploited Children (NCMEC), Cybertip.ca and the police. See [Child safety](/child-safety).",
            "**Intimate images shared without consent**, or threats to share them. See [Takedown requests](/takedown).",
            "Nudity or sexual content.",
            "Harassment, bullying, threats, or hate against people for who they are.",
            "Violence or gore, or encouraging violence or self-harm.",
            "Anything illegal, or that you don't have the right to share.",
            "Spam, scams, or pretending to be someone else.",
          ],
        },
        {
          kind: "p",
          text: "Don't try to get into accounts or events you weren't invited to, collect other people's photos or details in bulk, or disrupt Everglow.",
        },
      ],
    },
    {
      id: "reporting",
      source: "docs/moderation.md (Who moderates), §2, §3, §6, §8",
      heading: "Reporting and blocking",
      blocks: [
        {
          kind: "list",
          items: [
            "You can report a photo, a person or a whole event from the app. Organizers handle most reports in their event first. Organizers never see who filed a report.",
            "Reports about an organizer, about an event itself, and every report for child safety or an intimate image go only to Everglow. So does any report an organizer leaves for 24 hours.",
            "Our aim is to act within 24 hours of a report reaching us, and within 48 hours for an intimate image shared without consent.",
            "You can block anyone you share an event with. You stop seeing each other's photos, and they aren't told.",
          ],
        },
      ],
    },
    {
      id: "enforcement",
      source: "docs/moderation.md §4, §5, §8; api/docs/moderation-runbook.md",
      heading: "What we do when the terms are broken",
      blocks: [
        {
          kind: "p",
          text: "Depending on what happened, an organizer or Everglow may hide or remove the content, remove the person from the event and stop them from joining it again, pause or suspend the event, or suspend the account everywhere. We report what the law asks us to report.",
        },
        {
          kind: "p",
          text: `A suspended account can still sign in to see that it is suspended, and to delete itself. If you think we got it wrong, write to ${mailLink("safety")}.`,
        },
        {
          kind: "p",
          text: "Deleting your account and signing in again with the same Apple or Google account doesn't lift a suspension or a ban from an event.",
        },
      ],
    },
    {
      id: "availability",
      source: "mobile/features/profile/legal-content.ts (Service availability)",
      heading: "The service",
      blocks: [
        {
          kind: "p",
          text: "We work to keep Everglow running reliably, but we provide it as is. As far as the law allows, we give no warranties, and we are not liable for lost photos or for indirect losses. Nothing in these terms takes away rights the law gives you as a consumer, such as those in Quebec. Features may change. Photos are removed when their event closes, so don't use Everglow as your only copy of a photo.",
        },
      ],
    },
    {
      id: "changes",
      source: "mobile/features/profile/legal-content.ts (Changes to these terms); docs/moderation.md §10",
      heading: "Changes to these terms",
      blocks: [
        {
          kind: "p",
          text: "We may update these terms as Everglow changes. We change the date at the top when we do, and tell you about important changes before they take effect. If you don't agree with them, you can delete your account. Using the app after that means you accept the new terms.",
        },
      ],
    },
    {
      id: "law",
      source: "Owner's decision, 2026-12-23",
      heading: "Law and disputes",
      blocks: [
        {
          kind: "p",
          text: `If something goes wrong, write to ${mailLink("legal")} first, so that we can try to solve it. These terms follow the law of Ontario and the laws of Canada that apply there, and Ontario's courts decide disputes. If the law where you live gives you the right to use its courts or its rules, you keep that right.`,
        },
      ],
    },
    {
      id: "contact",
      source: "landing/src/lib/contacts.ts",
      heading: "Contact",
      blocks: [
        {
          kind: "list",
          items: [
            `Questions about these terms: ${mailLink("legal")}`,
            `Child safety and takedown requests: ${mailLink("safety")}`,
            `Privacy: ${mailLink("privacy")}`,
          ],
        },
      ],
    },
  ],
};

export default terms;
