import { Waitlist } from "@/components/sections/cta/waitlist";
import { BrandMark } from "@/components/ui/brand-mark";
import { Container } from "@/components/ui/container";
import { EdgeLabel } from "@/components/ui/edge-label";
import { PencilUnderline } from "@/components/ui/pencil-underline";
import { cn } from "@/lib/cn";
import { getTranslations } from "next-intl/server";
import Image from "next/image";

const enter = "animate-hero-enter motion-reduce:animate-none";

/** Fills the opening viewport above the sticky site nav; on phones it runs past it. */
export const Hero = async () => {
  const t = await getTranslations("common.hero");

  return (
    <section id="home" className="flex min-h-0 flex-1 flex-col">
      <Container className="grid min-h-0 flex-1 content-center items-center gap-8 py-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] md:content-normal md:items-stretch md:gap-6 md:py-5 lg:gap-8">
        <div className="flex min-w-0 flex-col justify-center">
          <BrandMark
            className={cn(
              "font-display text-[clamp(1.75rem,3.5vw,2.5rem)] leading-none font-semibold tracking-[-0.03em]",
              enter,
            )}
          >
            {t("brand")}
          </BrandMark>
          <EdgeLabel className={cn("text-edge mt-4 mb-3 block sm:mt-5 sm:mb-4", enter, "[animation-delay:120ms]")}>
            {t("eyebrow")}
          </EdgeLabel>
          <h1
            className={cn(
              "font-display text-strong max-w-[11ch] text-[clamp(2.25rem,6.5vw,4.75rem)] leading-[0.95] font-semibold tracking-[-0.045em]",
              enter,
              "[animation-delay:220ms]",
            )}
          >
            {t("headlineBefore")} <PencilUnderline>{t("headlineMark")}</PencilUnderline>
          </h1>
          <p
            className={cn(
              "text-muted mt-4 max-w-[54ch] text-base leading-[1.55] sm:mt-5 sm:text-lg md:text-xl",
              enter,
              "[animation-delay:280ms]",
            )}
          >
            {t("body")}
          </p>
          <div className={cn(enter, "[animation-delay:340ms]")}>
            <Waitlist />
          </div>
        </div>
        {/* On phones a smaller screenshot sits under the form; from md it fills the right column. */}
        <div className={cn("relative min-h-0", enter, "[animation-delay:200ms]")}>
          <Image
            src="/design/hero-phone.jpg"
            alt={t("imageAlt")}
            width={780}
            height={1688}
            priority
            className="border-border mx-auto block h-auto w-[180px] rounded-[24px] object-contain shadow-[0_0_0_1px_var(--border-default)] md:absolute md:top-0 md:left-1/2 md:h-full md:w-auto md:max-w-full md:-translate-x-1/2 md:rounded-[36px] lg:rounded-[40px]"
            sizes="(min-width: 1024px) 45vw, (min-width: 768px) 42vw, 180px"
          />
        </div>
      </Container>
    </section>
  );
};
