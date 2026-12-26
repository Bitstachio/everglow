import { EdgePrint, EdgeValue } from "@/components/ui/edge-print";
import { formatDate } from "@/lib/format-date";
import { Trans, useTranslation } from "react-i18next";

type PhotosKeptUntilProps = {
  /** The last day of the event. Null when it never closes: then there is nothing to say. */
  closesAt: Date | null;
  className?: string;
};

/** What the chosen day and duration come to: "Photos kept until Fri, 15 Jan, then deleted for everyone". */
export const PhotosKeptUntil = ({ closesAt, className }: PhotosKeptUntilProps) => {
  const { t } = useTranslation("create");
  if (!closesAt) return null;
  return (
    <EdgePrint className={className}>
      <Trans
        t={t}
        i18nKey="duration.kept"
        values={{ closes: formatDate(closesAt) }}
        components={{ value: <EdgeValue>{null}</EdgeValue> }}
      />
    </EdgePrint>
  );
};
