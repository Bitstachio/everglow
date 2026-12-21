import { Waitlist } from "@/components/sections/cta/waitlist";
import { Invite } from "@/components/sections/invite/invite";
import { BrandMark } from "@/components/ui/brand-mark";
import { defaultLocale } from "@/i18n/config";
import type { Metadata } from "next";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, getTranslations, setRequestLocale } from "next-intl/server";

/**
 * The page for every address without a file of its own. GitHub Pages can't
 * send `/join/<token>` to one page, so this is also the invite page. Its
 * metadata is the same for every invite and names no event: link previews and
 * search engines read it without opening the invite.
 */
export const generateMetadata = async (): Promise<Metadata> => {
  const t = await getTranslations({ locale: defaultLocale, namespace: "invite.metadata" });
  return {
    title: t("title"),
    description: t("description"),
    openGraph: { title: t("title"), description: t("description"), siteName: "Everglow" },
    robots: { index: false },
    // The address holds the invite's token, so no other site is told it.
    referrer: "no-referrer",
  };
};

const NotFound = async () => {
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

export default NotFound;
