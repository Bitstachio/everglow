import { Waitlist } from "@/components/sections/cta/waitlist";
import { BrandMark } from "@/components/ui/brand-mark";
import { defaultLocale } from "@/i18n/config";
import { shareMetadata } from "@/lib/share-metadata";
import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { Invite } from "./invite";

// The address can hold the invite's token, so no search engine keeps it and no other site is told it.
const PRIVATE = { robots: { index: false }, referrer: "no-referrer" } as const;

/**
 * The same for every invite, and it names no event: link previews and search
 * engines read it without opening the invite.
 */
export const inviteMetadata = async (): Promise<Metadata> => {
  const t = await getTranslations({ locale: defaultLocale, namespace: "invite.metadata" });
  return {
    ...shareMetadata({
      title: t("title"),
      description: t("description"),
      image: { url: "/invite-preview.png", alt: t("imageAlt") },
    }),
    // `Invite` writes the browser tab's title, since `/join` without a code isn't an invite.
    title: null,
    ...PRIVATE,
  };
};

/** For an address without a file of its own. `Invite` adds the title once it has read the address. */
export const notFoundMetadata: Metadata = PRIVATE;

/** The page an invite link opens for someone without the app. */
export const InvitePage = async ({ startsAsInvite }: { startsAsInvite?: boolean }) => {
  setRequestLocale(defaultLocale);
  const { invite } = await getMessages({ locale: defaultLocale });

  return (
    <NextIntlClientProvider locale={defaultLocale} messages={{ invite }}>
      <main className="mx-auto min-h-svh w-full max-w-[30rem] px-5 pt-8 pb-16">
        <BrandMark className="font-display mb-10 text-2xl leading-none font-semibold tracking-[-0.03em]">
          Everglow
        </BrandMark>
        <Invite waitlist={<Waitlist />} startsAsInvite={startsAsInvite} />
      </main>
    </NextIntlClientProvider>
  );
};
