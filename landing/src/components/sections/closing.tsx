import { Waitlist } from "@/components/sections/cta/waitlist";
import { Container } from "@/components/ui/container";
import { EdgeLabel } from "@/components/ui/edge-label";
import { getTranslations } from "next-intl/server";

/** The waitlist again at the end, for people who read to the bottom. */
export const Closing = async () => {
  const t = await getTranslations("cta.closing");

  return (
    <section id="waitlist" className="scroll-mt-[var(--site-nav-h)] pt-24">
      <Container>
        <EdgeLabel className="text-edge mb-3 block">{t("eyebrow")}</EdgeLabel>
        <h2 className="font-display text-strong max-w-[20ch] text-[clamp(2rem,4vw,2.75rem)] leading-none font-semibold tracking-[-0.035em]">
          {t("headline")}
        </h2>
        <Waitlist />
      </Container>
    </section>
  );
};
