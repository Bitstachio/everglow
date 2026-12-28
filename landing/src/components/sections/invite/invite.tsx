"use client";

import { EdgeLabel } from "@/components/ui/edge-label";
import { LeaderButton } from "@/components/ui/leader-button";
import { APP_STORE_URL, appInviteUrl, formatInviteDate, Invite as InviteDetails, PLAY_STORE_URL } from "@/lib/invites";
import { useLocale, useTranslations } from "next-intl";
import { ReactNode } from "react";
import { useInvite } from "./use-invite";

const PaperField = ({ label, value }: { label: string; value: string }) => (
  <div className="border-paper-ink-2/40 flex items-baseline gap-4 border-b pt-3 pb-1.5">
    <dt className="text-paper-ink-2 w-16 shrink-0">
      <EdgeLabel>{label}</EdgeLabel>
    </dt>
    <dd className="font-hand text-ink-blue min-w-0 flex-1 text-[1.7rem] leading-none wrap-break-word">{value}</dd>
  </div>
);

/** The same paper invite the app shows, filled in with the event. */
const InvitePaper = ({ invite }: { invite: InviteDetails }) => {
  const t = useTranslations("invite");
  const locale = useLocale();

  return (
    <div className="bg-paper text-paper-ink mt-7 rounded-[3px] px-5 pt-5 pb-6">
      <div className="border-paper-ink border-b-2 pb-2">
        <EdgeLabel className="font-semibold">{t("paper.title")}</EdgeLabel>
      </div>
      <dl>
        <PaperField label={t("paper.event")} value={invite.title} />
        {invite.hostName ? <PaperField label={t("paper.from")} value={invite.hostName} /> : null}
        <PaperField label={t("paper.date")} value={formatInviteDate(invite.date, locale)} />
      </dl>
      {invite.description ? (
        <p className="mt-4 text-[17px] leading-[1.5] wrap-break-word whitespace-pre-line">{invite.description}</p>
      ) : null}
    </div>
  );
};

/** The stores once the app is in them; until then, the waitlist. */
const GetTheApp = ({ waitlist }: { waitlist: ReactNode }) => {
  const t = useTranslations("invite.getApp");
  const stores = [
    { href: APP_STORE_URL, label: t("appStore") },
    { href: PLAY_STORE_URL, label: t("playStore") },
  ].filter((store) => store.href);

  return (
    <div className="border-border mt-10 border-t pt-6">
      <h2 className="text-strong text-lg font-semibold">{t("heading")}</h2>
      {stores.length > 0 ? (
        <>
          <p className="text-muted mt-2 leading-normal">{t("body")}</p>
          <div className="mt-4 flex flex-wrap gap-x-6 gap-y-3">
            {stores.map((store) => (
              <a key={store.href} href={store.href} className="text-strong font-semibold underline underline-offset-4">
                {store.label}
              </a>
            ))}
          </div>
        </>
      ) : (
        <>
          <p className="text-muted mt-2 leading-normal">{t("notYet")}</p>
          {waitlist}
        </>
      )}
    </div>
  );
};

const Message = ({ heading, body }: { heading: string; body?: string }) => (
  <>
    <h1 className="font-display text-strong text-[clamp(2.25rem,9vw,3.5rem)] leading-[0.98] font-semibold tracking-[-0.04em]">
      {heading}
    </h1>
    {body ? <p className="text-muted mt-4 text-lg leading-normal">{body}</p> : null}
  </>
);

const InviteAnswer = ({ waitlist, token, result }: { waitlist: ReactNode } & ReturnType<typeof useInvite>) => {
  const t = useTranslations("invite");

  // Nothing is drawn until the address is known, so an invite never flashes "page not found".
  if (token === undefined || (token && !result)) {
    return (
      <p role="status" className="sr-only">
        {t("loading")}
      </p>
    );
  }

  if (token === null) {
    return (
      <>
        <Message heading={t("notFound.heading")} />
        <LeaderButton href="/en" className="mt-8">
          {t("notFound.home")}
        </LeaderButton>
      </>
    );
  }

  if (result?.kind === "gone") return <Message heading={t("gone.heading")} body={t("gone.body")} />;

  const invite = result?.kind === "found" ? result.invite : null;
  if (invite?.galleryState === "CLOSED") {
    return <Message heading={t("closed.heading")} body={t("closed.body", { title: invite.title })} />;
  }

  return (
    <>
      <Message heading={t("heading")} body={t("body")} />
      {invite ? <InvitePaper invite={invite} /> : null}
      <LeaderButton href={appInviteUrl(token)} className="mt-7 w-full">
        {t("open")}
      </LeaderButton>
      <GetTheApp waitlist={waitlist} />
    </>
  );
};

type InviteProps = {
  waitlist: ReactNode;
  /** The built file is titled as an invite, for chat apps, which don't run the page. */
  startsAsInvite?: boolean;
};

/** What an invite link opens for someone without the app; on any other address, "page not found". */
export const Invite = ({ waitlist, startsAsInvite = false }: InviteProps) => {
  const t = useTranslations("invite");
  const { token, result } = useInvite();
  const isInvite = token === undefined ? startsAsInvite : token !== null;

  return (
    <>
      {/* 404.html answers a wrong address and an older invite link, so it has no title until the address is read. */}
      {token === undefined && !startsAsInvite ? null : (
        <title>{isInvite ? t("metadata.title") : t("notFound.title")}</title>
      )}
      <InviteAnswer waitlist={waitlist} token={token} result={result} />
    </>
  );
};
