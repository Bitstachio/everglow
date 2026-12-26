import { Waitlist } from "@/components/sections/cta/waitlist";
import { BrandMark } from "@/components/ui/brand-mark";
import { defaultLocale } from "@/i18n/config";
import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";
import { Invite } from "./invite";

/**
 * The same for every invite, and it names no event: link previews and search
 * engines read it without opening the invite.
 */
export const inviteMetadata = async (): Promise<Metadata> => {
  const t = await getTranslations({ locale: defaultLocale, namespace: "invite.metadata" });
  const title = t("title");
  const description = t("description");
  const images = [{ url: "/invite-preview.png", width: 1200, height: 630, alt: t("imageAlt") }];
  return {
    metadataBase: new URL("https://everglow.social"),
    title,
    description,
    openGraph: { title, description, siteName: "Everglow", type: "website", images },
    twitter: { card: "summary_large_image", title, description, images },
    robots: { index: false },
    // The address holds the invite's token, so no other site is told it.
    referrer: "no-referrer",
  };
};

/** The page an invite link opens for someone without the app. */
export const InvitePage = async () => {
  setRequestLocale(defaultLocale);
  const { invite } = await getMessages({ locale: defaultLocale });

  return (
    <NextIntlClientProvider locale={defaultLocale} messages={{ invite }}>
      <main className="mx-auto min-h-svh w-full max-w-[30rem] px-5 pt-8 pb-16">
        <BrandMark className="font-display mb-10 text-2xl leading-none font-semibold tracking-[-0.03em]">
          Everglow
        </BrandMark>
        <Invite waitlist={<Waitlist />} />
      </main>
    </NextIntlClientProvider>
  );
};
