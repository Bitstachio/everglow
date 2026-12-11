import { Container } from "@/components/ui/container";
import { EdgeLabel } from "@/components/ui/edge-label";
import { getTranslations } from "next-intl/server";

/** What the app does today: one row per thing, each one shipped. */
const ITEM_KEYS = [0, 1, 2] as const;

export const What = async () => {
  const t = await getTranslations("what");

  return (
    <section id="what" className="scroll-mt-[var(--site-nav-h)] pt-24">
      <Container>
        <EdgeLabel className="text-edge mb-3 block">{t("eyebrow")}</EdgeLabel>
        <h2 className="font-display text-strong mb-7 max-w-[20ch] text-[clamp(2rem,4vw,2.75rem)] leading-none font-semibold tracking-[-0.035em]">
          {t("headline")}
        </h2>

        <ol className="border-strong m-0 grid list-none border-t-2 p-0 md:grid-cols-3 md:gap-10">
          {ITEM_KEYS.map((i) => (
            <li key={i} className="border-b border-b-[var(--border-muted)] py-10">
              <EdgeLabel className="text-edge mb-2.5 block">{t(`items.${i}.eyebrow`)}</EdgeLabel>
              <h3 className="font-display text-strong mb-3 text-[clamp(1.625rem,3vw,2.125rem)] leading-[1.1] font-semibold tracking-[-0.03em]">
                {t(`items.${i}.title`)}
              </h3>
              <p className="text-muted m-0 max-w-[46ch] leading-[1.55]">{t(`items.${i}.body`)}</p>
            </li>
          ))}
        </ol>
      </Container>
    </section>
  );
};
