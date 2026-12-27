import { useLocalSearchParams, useNavigation } from "expo-router";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

/** How long the note stays on the roll. */
export const ARRIVAL_NOTE_MS = 4000;

/**
 * The note a roll shows when an invite opened it (06.6, 06.7), read from
 * the route: `arrival=joined` or `arrival=already`. It goes after a
 * few seconds and takes the params with it, so coming back doesn't repeat it.
 * They are this event's own: `router.setParams` would change the screen in front.
 * An invite never changes a role, so someone who can only look (`viewsOnly`) is
 * told who can change that, in case they came to add photos.
 */
export const useArrivalNote = (viewsOnly = false): string | null => {
  const { t } = useTranslation("join");
  const { arrival } = useLocalSearchParams<{ arrival?: string }>();
  const navigation = useNavigation<{ setParams: (params: { arrival?: string }) => void }>();
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (!arrival) return;
    const timer = setTimeout(() => {
      setDismissed(true);
      navigation.setParams({ arrival: undefined });
    }, ARRIVAL_NOTE_MS);
    return () => clearTimeout(timer);
  }, [arrival, navigation]);

  if (dismissed) return null;
  if (arrival === "already") return t(viewsOnly ? "arrived.alreadyViewer" : "arrived.already");
  return arrival === "joined" ? t("arrived.joined") : null;
};
