"use client";

import { useRouter } from "next/navigation";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Button, ButtonLink } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { signInUrl } from "@/lib/auth/paths";

type Failure = { code: string; retryAfter: number };
type View =
  | { status: "hidden" }
  | { status: "loading" }
  | { status: "shown"; url: string }
  | { status: "failed"; failure: Failure };

/** Only for a refusal that forgot to say how long. The limit counts by the minute. */
const DEFAULT_WAIT = 60;

const readFailure = async (response: Response): Promise<Failure> => {
  const body: unknown = await response.json().catch(() => null);
  // The guard answers a session that has ended with a bare 401.
  const fallback = response.status === 401 ? "UNAUTHORIZED" : "UNKNOWN";
  const code = body && typeof body === "object" && "code" in body ? String(body.code) : fallback;
  return { code, retryAfter: Number(response.headers.get("retry-after")) || DEFAULT_WAIT };
};

/** Fetches the photo into this page's memory only. Leaving or hiding it frees that, or stops it halfway. */
const useImage = (address: string) => {
  const [view, setView] = useState<View>({ status: "hidden" });
  const release = useRef(() => {});

  const hide = () => {
    release.current();
    setView({ status: "hidden" });
  };

  const show = async () => {
    release.current();
    const controller = new AbortController();
    release.current = () => controller.abort();
    setView({ status: "loading" });

    try {
      const response = await fetch(address, {
        method: "POST",
        cache: "no-store",
        // Signed out meanwhile: don't take the sign-in page for the photo.
        redirect: "error",
        signal: controller.signal,
      });
      const next = response.ok ? await response.blob() : await readFailure(response);
      if (controller.signal.aborted) return;
      if (!(next instanceof Blob)) return setView({ status: "failed", failure: next });

      const url = URL.createObjectURL(next);
      release.current = () => URL.revokeObjectURL(url);
      setView({ status: "shown", url });
    } catch {
      if (!controller.signal.aborted) setView({ status: "failed", failure: { code: "UNREACHABLE", retryAfter: 0 } });
    }
  };

  const failToDraw = () => {
    release.current();
    setView({ status: "failed", failure: { code: "CANNOT_DRAW", retryAfter: 0 } });
  };

  useEffect(() => () => release.current(), []);

  return { view, show, hide, failToDraw };
};

const useCountdown = (seconds: number) => {
  const [left, setLeft] = useState(seconds);
  useEffect(() => {
    const endsAt = Date.now() + seconds * 1000;
    const timer = setInterval(() => setLeft(Math.max(0, Math.ceil((endsAt - Date.now()) / 1000))), 500);
    return () => clearInterval(timer);
  }, [seconds]);
  return left;
};

type FrameProps = { title: string; description: ReactNode; children?: ReactNode };

const Frame = ({ title, description, children }: FrameProps) => (
  <div className="flex min-h-65 flex-col items-center justify-center gap-2 rounded-table bg-background-subtle p-6 text-center ring-1 ring-gray-400">
    <span className="mb-1 scale-150 text-gray-900">
      <Icon name="lock" />
    </span>
    <h3 className="text-base font-semibold">{title}</h3>
    <div className="max-w-[52ch] text-pretty text-gray-900">{description}</div>
    {children && <div className="mt-2 flex flex-wrap justify-center gap-2">{children}</div>}
  </div>
);

const RateLimited = ({ seconds, thing, onRetry }: { seconds: number; thing: string; onRetry: () => void }) => {
  const left = useCountdown(seconds);
  return (
    <Frame
      title="Too Many in One Minute"
      description={`10 photos a minute is the most you can open.${left > 0 ? ` Wait ${left} more ${left === 1 ? "second" : "seconds"}.` : ""}`}
    >
      <Button size="large" disabled={left > 0} onClick={onRetry}>
        View {thing}
      </Button>
    </Frame>
  );
};

type FailedProps = Pick<ImageViewerProps, "thing" | "returnTo"> & { failure: Failure; onRetry: () => void };

const Failed = ({ failure, thing, returnTo, onRetry }: FailedProps) => {
  const router = useRouter();
  const lower = thing.toLowerCase();

  switch (failure.code) {
    case "RATE_LIMIT_EXCEEDED":
      return <RateLimited seconds={failure.retryAfter} thing={thing} onRetry={onRetry} />;
    case "EVIDENCE_NOT_AVAILABLE":
      return (
        <Frame
          title={`There Is No ${thing}`}
          description={
            thing === "Cover"
              ? "The event had no cover when it was reported, or no copy was kept."
              : `No copy of the ${lower} was kept, or it was deleted since.`
          }
        />
      );
    // These two are about the picture on an account's page.
    case "NOT_FOUND":
      return <Frame title={`There Is No ${thing}`} description="Its file is gone, or the account was deleted since." />;
    case "CHANGED_SINCE_SHOWN":
      return (
        <Frame
          title={`The ${thing} Has Changed`}
          description="It was replaced or removed after you opened this page, so nothing was opened."
        >
          <Button size="large" onClick={() => router.refresh()}>
            Reload Page
          </Button>
        </Frame>
      );
    case "EVIDENCE_REPORT_CLOSED":
      return (
        <Frame
          title="The Report Has Closed"
          description={`Someone closed it while you were here. A closed report’s ${lower} opens only while a hold is set.`}
        >
          <Button size="large" onClick={() => router.refresh()}>
            Reload Report
          </Button>
        </Frame>
      );
    case "CANNOT_HANDLE_OWN_REPORT":
      return <Frame title="This Report Is About You" description="Another moderator has to look at it." />;
    case "UNAUTHORIZED":
      return (
        <Frame title="Your Sign-In Ended" description="Sign in again to go on here.">
          <ButtonLink size="large" href={signInUrl({ notice: "ended", returnTo })}>
            Sign In
          </ButtonLink>
        </Frame>
      );
    case "PLATFORM_MODERATOR_ONLY":
    case "ACCOUNT_SUSPENDED":
      return <Frame title="You Can’t Open This" description="Your account no longer has access." />;
    case "CANNOT_DRAW":
      return (
        <Frame
          title={`This Browser Can’t Show the ${thing}`}
          description="It may be an iPhone photo in the HEIC format, which only Safari can show. Open this page there."
        />
      );
    default:
      return (
        <Frame title={`The ${thing} Didn’t Load`} description="Trying again counts as another look in the log.">
          <Button size="large" onClick={onRetry}>
            Try Again
          </Button>
        </Frame>
      );
  }
};

type ImageViewerProps = {
  /** Our own route that passes the image on. */
  address: string;
  /** The page to come back to after signing in again. */
  returnTo: string;
  /** What to call it: "Reported Photo" or "Profile Picture". */
  name: string;
  /** What it shows: "Photo", "Cover" or "Picture". */
  thing: string;
  /** When the page knows beforehand. */
  isHeic?: boolean;
};

/** Shows nothing, and asks for nothing, until the moderator clicks: Everglow logs each look under their name. */
export const ImageViewer = ({ address, returnTo, name, thing, isHeic = false }: ImageViewerProps) => {
  const { view, show, hide, failToDraw } = useImage(address);
  const region = useRef<HTMLDivElement>(null);
  const lower = thing.toLowerCase();

  // The button that had the focus is gone each time the view changes.
  const keepFocus = (act: () => void) => () => {
    region.current?.focus();
    act();
  };

  return (
    <div ref={region} tabIndex={-1} role="group" aria-label={name} className="outline-none">
      <p role="status" className="sr-only">
        {view.status === "loading" && `Loading ${thing}`}
        {view.status === "shown" && `The ${lower} is shown`}
      </p>
      {view.status === "hidden" && (
        <Frame
          title={`The ${thing} Isn’t Loaded`}
          description={
            <>
              Open it only if you need it to decide. Each look is logged under your name, and 10 a minute is the most
              you can open.
              {isHeic && " This one is in the HEIC format, which only Safari can show."}
            </>
          }
        >
          <Button size="large" onClick={keepFocus(show)}>
            View {thing}
          </Button>
        </Frame>
      )}
      {view.status === "loading" && (
        <Frame
          title={`Loading ${thing}…`}
          description="It comes straight from Everglow and isn’t saved on this computer."
        >
          <Button size="large" onClick={keepFocus(hide)}>
            Cancel
          </Button>
        </Frame>
      )}
      {view.status === "failed" && (
        <div role="alert">
          <Failed failure={view.failure} thing={thing} returnTo={returnTo} onRetry={keepFocus(show)} />
        </div>
      )}
      {view.status === "shown" && (
        <div className="flex flex-col gap-3">
          {/* Not next/image: its optimizer keeps copies. Dragging and the menu are ways to save it by accident. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={view.url}
            alt={`The ${name.toLowerCase()}`}
            draggable={false}
            onContextMenu={(event) => event.preventDefault()}
            onError={failToDraw}
            className="max-h-[70vh] w-full rounded-table bg-background-subtle object-contain ring-1 ring-gray-400"
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-[13px] text-gray-900">Don’t copy, save or forward it. This look is in the log.</p>
            <Button onClick={keepFocus(hide)}>Hide {thing}</Button>
          </div>
        </div>
      )}
    </div>
  );
};
