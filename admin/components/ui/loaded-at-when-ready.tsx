import { Suspense } from "react";
import { LoadedAt, LoadedAtSkeleton } from "@/components/ui/loaded-at";
import { serverNow } from "@/lib/time";

type Data = { /** What the page asked for. */ data: Promise<unknown> };

/** Nothing when the data didn't load: the part that shows it says so. */
const WhenLoaded = async ({ data }: Data) => {
  const isLoaded = await data.then(
    () => true,
    () => false,
  );
  return isLoaded && <LoadedAt now={serverNow()} />;
};

/** LoadedAt for a page whose data is still on its way. It needs a new key when the address asks for something else. */
export const LoadedAtWhenReady = ({ data }: Data) => (
  <Suspense fallback={<LoadedAtSkeleton />}>
    <WhenLoaded data={data} />
  </Suspense>
);
