import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { routing } from "@/i18n/routing";
import { shareMetadata } from "./share-metadata";

type SitePage = { locale: string; path?: string; title?: string; description?: string };

/** The card for a page of the site: its own words, or the site's, with the site's picture. */
export const siteMetadata = async ({ locale, path = "", title, description }: SitePage) => {
  const known = hasLocale(routing.locales, locale) ? locale : routing.defaultLocale;
  const t = await getTranslations({ locale: known, namespace: "common.metadata" });
  return shareMetadata({
    title: title ?? t("title"),
    description: description ?? t("description"),
    path: `/${known}${path}`,
    image: { url: "/share-preview.png", alt: t("imageAlt") },
  });
};
