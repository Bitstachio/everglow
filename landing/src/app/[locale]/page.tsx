import { Closing } from "@/components/sections/closing";
import { Faq } from "@/components/sections/faq";
import { Gone } from "@/components/sections/gone";
import { Hero } from "@/components/sections/hero";
import { PhotoStrip } from "@/components/sections/photo-strip";
import { Usual } from "@/components/sections/usual";
import { What } from "@/components/sections/what/what";
import { SiteFooter } from "@/components/ui/site-footer";
import { SiteNav } from "@/components/ui/site-nav/site-nav";
import { routing } from "@/i18n/routing";
import { hasLocale } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";

type HomePageProps = {
  params: Promise<{ locale: string }>;
};

const HomePage = async ({ params }: HomePageProps) => {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();

  setRequestLocale(locale);

  return (
    <>
      {/* Hero fills the fold, with the site nav on its bottom edge; on phones it is taller, to fit the screenshot */}
      <div className="flex min-h-[calc(100svh-var(--site-nav-h))] flex-col md:h-[calc(100svh-var(--site-nav-h))]">
        <Hero />
      </div>
      {/* Sibling so sticky works for the rest of the page */}
      <SiteNav />
      {/* Just enough pad for FAQ to reach the sticky nav (spy), not a fixed half-viewport */}
      <main className="pb-[max(6rem,calc(100svh-var(--site-nav-h)-36rem))]">
        <PhotoStrip />
        <Usual />
        <What />
        <Gone />
        <Faq />
        <Closing />
      </main>
      <SiteFooter />
    </>
  );
};

export default HomePage;

export const generateStaticParams = () =>
  routing.locales.map((locale) => ({
    locale,
  }));
