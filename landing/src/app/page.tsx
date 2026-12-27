import { defaultLocale } from "@/i18n/config";
import { siteMetadata } from "@/lib/site-metadata";

const HOME = `/${defaultLocale}`;

export const generateMetadata = () => siteMetadata({ locale: defaultLocale });

/**
 * Sends people on to the home page. Not with `redirect()`: a static export
 * writes that as an error page without a title, which is what a link to
 * everglow.social would then show when shared.
 */
const RootPage = () => (
  <>
    <meta httpEquiv="refresh" content={`0;url=${HOME}`} />
    <a href={HOME} className="sr-only">
      Everglow
    </a>
  </>
);

export default RootPage;
