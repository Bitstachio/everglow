import { WaitlistForm } from "@/components/sections/cta/waitlist-form";
import { getTranslations } from "next-intl/server";

/** The waitlist form with its copy, the same wherever the page offers it. */
export const Waitlist = async () => {
  const t = await getTranslations("cta");
  const hero = await getTranslations("common.hero");

  return (
    <WaitlistForm
      emailLabel={t("emailLabel")}
      emailPlaceholder={t("emailPlaceholder")}
      button={t("button")}
      submitting={t("submitting")}
      note={hero("note")}
      copy={{
        invalidEmail: t("invalidEmail"),
        notConfigured: t("notConfigured"),
        error: t("error"),
        success: t("success"),
      }}
    />
  );
};
