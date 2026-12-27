import * as WebBrowser from "expo-web-browser";

/**
 * The public website. The site only serves English today, so every link uses
 * `/en` whatever the app's language.
 */
export const WEBSITE_URL = "https://everglow.social/en";

/** Addresses the website gives too (`landing/src/lib/contacts.ts`); keep them the same. */
export const CONTACT_EMAILS = {
  /** General questions. */
  hello: "hello@everglow.social",
  /** Where the terms send someone who thinks a suspension is wrong. */
  safety: "safety@everglow.social",
} as const;

/** Legal pages on the website. The app links to these instead of keeping its own copy. */
const LEGAL_PATHS = {
  terms: "/terms",
  privacy: "/privacy",
  childSafety: "/child-safety",
} as const;

export type LegalPage = keyof typeof LEGAL_PATHS;

export const legalPageUrl = (page: LegalPage) => `${WEBSITE_URL}${LEGAL_PATHS[page]}`;

/** Opens a legal page in the in-app browser, so people come back to where they were. */
export const openLegalPage = async (page: LegalPage) => {
  await WebBrowser.openBrowserAsync(legalPageUrl(page));
};
