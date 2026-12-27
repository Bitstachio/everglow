import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

/** How long the note stays on the roll. */
export const ARRIVAL_NOTE_MS = 4000;

/**
 * The note a roll shows when an invite opened it (06.6, 06.7), read from
 * the route: `arrival=joined` or `arrival=already`. It goes after a
 * few seconds and takes the params with it, so coming back doesn't repeat it.
 * An invite never changes a role, so someone who can only look (`viewsOnly`) is
 * told who can change that, in case they came to add photos.
 */
export const useArrivalNote = (viewsOnly = false): string | null => {
  const { t } = useTranslation("join");
  const { arrival } = useLocalSearchParams<{ arrival?: string }>();
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (!arrival) return;
    const timer = setTimeout(() => {
      setDismissed(true);
      router.setParams({ arrival: undefined });
    }, ARRIVAL_NOTE_MS);
    return () => clearTimeout(timer);
  }, [arrival]);

  if (dismissed) return null;
  if (arrival === "already") return t(viewsOnly ? "arrived.alreadyViewer" : "arrived.already");
  return arrival === "joined" ? t("arrived.joined") : null;
};
