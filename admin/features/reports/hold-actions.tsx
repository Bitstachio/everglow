"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, type Refusal } from "@/components/ui/confirm-dialog";
import { SelectField, TextField } from "@/components/ui/field";
import { Note } from "@/components/ui/note";
import { EndTime } from "@/components/ui/time";
import { ChangeGroup } from "@/features/changes/change-group";
import { useChange } from "@/features/changes/use-change";
import { holdReport, recordReferral, releaseReport } from "@/features/reports/actions";
import { type HoldReason, holdDays, holdReasonLabels } from "@/features/reports/holds";
import type { Report, ShownHeld, ShownHold } from "@/lib/api/reports";
import { dayOf, endOfDay } from "@/lib/time";

type HoldActionsProps = {
  reportId: string;
  /** Which report, for the dialogs. */
  about: string;
  /** What the report is on, inside a sentence. */
  target: string;
  /** Null when it isn't held. */
  heldUntil: string | null;
  /** The hold as the page shows it, if any, for a new one. Null when none may take its place. */
  change: ShownHold | null;
  /** The same for a release. Null when there is nothing to release. */
  release: ShownHeld | null;
  /** What a release leaves, if anything. */
  keptUntil: string | null;
  isChildSafety: boolean;
  /** Releasing deletes our copy of a removed intimate image at once. */
  isCopyDeleted: boolean;
  /** What to type before that. */
  finalWord: string;
  /** The server's time. */
  now: number;
  reason: HoldReason;
  /** The report to the authorities as the page shows it. */
  recorded: Pick<Report, "authorityReference" | "authorityReportedAt">;
};

/** What someone filled in before it was refused. */
type Typed = {
  hold?: { until: string; reason: string } | null;
  authority?: { reference: string; submittedAt: string } | null;
};

/**
 * Which dialog is open, with everything as it was then. The page can change under a dialog, and a moderator decides from
 * what they read.
 */
type Asking = { dialog: "hold" | "release" | "authority"; shown: HoldActionsProps; typed: Typed };

type HoldDialogProps = HoldActionsProps & {
  typed: Typed;
  onRefused: (typed: Typed) => void;
  onClose: () => void;
  /** Waits for the change, and says `message` in a toast when it worked. */
  finish: (change: Promise<Refusal | null>, message: string) => Promise<Refusal | null>;
};

const text = (fields: FormData, name: string) => {
  const value = fields.get(name);
  return typeof value === "string" ? value : "";
};

/** "2026-12-21T19:40", the way a date and time field writes a moment in the reader's own time. */
const localMinute = (at: Date) =>
  new Date(at.getTime() - at.getTimezoneOffset() * 60_000).toISOString().slice(0, "yyyy-mm-ddThh:mm".length);

const HoldDialog = (props: HoldDialogProps) => {
  const { about, target, heldUntil, now, reason, reportId, change, typed, onRefused, onClose, finish } = props;
  // Opened by a click, so these are days in the moderator's own time zone, as the page shows them.
  const days = holdDays(now);
  const current = heldUntil && dayOf(Date.parse(heldUntil));
  const day = current && current >= days.first && current <= days.last ? current : days.usual;

  return (
    <ConfirmDialog
      title={heldUntil ? "Change Hold" : "Set Hold"}
      about={about}
      finalWord={null}
      action={heldUntil ? "Change Hold" : "Set Hold"}
      onClose={onClose}
      onConfirm={async (fields) => {
        const written = { until: text(fields, "until"), reason: text(fields, "reason") };
        const refusal = await finish(
          holdReport({
            reportId,
            until: new Date(endOfDay(written.until)).toISOString(),
            reason: written.reason as HoldReason,
            shown: change!,
          }),
          heldUntil ? `The hold for the report on ${target} is changed.` : `The report on ${target} is held.`,
        );
        onRefused({ hold: refusal && written });
        return refusal;
      }}
    >
      <p>
        The report and its evidence are kept until the end of this day in your time zone, even after the report closes.
        {heldUntil && " This replaces the hold it has now, also when the new day is earlier."}
      </p>
      {typed.hold && heldUntil && (
        <p>
          It is held until{" "}
          <strong className="font-medium">
            <EndTime at={heldUntil} />
          </strong>{" "}
          now. Below is what you chose before.
        </p>
      )}
      <TextField
        label="Hold Until"
        name="until"
        type="date"
        required
        min={days.first}
        max={days.last}
        defaultValue={typed.hold?.until ?? day}
        hint="A preservation request by the police is usually for 90 days. 3 years is the most."
      />
      <SelectField
        label="Reason"
        name="reason"
        defaultValue={typed.hold?.reason ?? reason}
        options={Object.entries(holdReasonLabels).map(([value, label]) => ({ value, label }))}
      />
    </ConfirmDialog>
  );
};

const ReleaseDialog = (props: HoldDialogProps) => {
  const { reportId, about, target, release, keptUntil, isChildSafety, isCopyDeleted, finalWord, onClose, finish } =
    props;
  return (
    <ConfirmDialog
      title="Release Hold"
      about={about}
      finalWord={isCopyDeleted ? finalWord : null}
      isOnlyDeletionFinal
      action="Release Hold"
      variant="error"
      onClose={onClose}
      onConfirm={() =>
        finish(
          releaseReport({ reportId, shown: release! }),
          keptUntil
            ? `The report on ${target} is now held only as long as the authority report needs it.`
            : `The report on ${target} is no longer held.`,
        )
      }
    >
      {isChildSafety && (
        <Note tone="amber" title="Child Safety">
          These are held for a year so that an investigation can still get the evidence. Release it only if it turned
          out to be something else.
        </Note>
      )}
      {keptUntil ? (
        <p>
          It went to the authorities, so the report and its evidence stay held until <EndTime at={keptUntil} />, a year
          after that.
        </p>
      ) : (
        <p>
          The report and its evidence are then deleted a year after the report closes, or tonight if that has passed.
        </p>
      )}
      {isCopyDeleted && <p>Our own copy of the image is deleted at once.</p>}
    </ConfirmDialog>
  );
};

const AuthorityDialog = (props: HoldDialogProps) => {
  const { reportId, about, target, recorded, onRefused, onClose, finish } = props;
  const typed = props.typed.authority;
  // Opened by a click, so this is the browser's own clock and time zone.
  const [now] = useState(() => localMinute(new Date()));

  return (
    <ConfirmDialog
      title="Record Authority Report"
      about={about}
      finalWord={null}
      action="Record Report"
      onClose={onClose}
      onConfirm={async (fields) => {
        const written = { reference: text(fields, "reference"), submittedAt: text(fields, "submittedAt") };
        const refusal = await finish(
          recordReferral({
            reportId,
            reference: written.reference,
            submittedAt: new Date(written.submittedAt).toISOString(),
            shown: recorded,
          }),
          `The authority report about ${target} is recorded.`,
        );
        onRefused({ authority: refusal && written });
        return refusal;
      }}
    >
      <p>
        This only writes it down: report it to the authorities yourself first. The report and its evidence are then held
        for at least a year from the day you did.
      </p>
      {typed && recorded.authorityReference && (
        <p>
          The number recorded now is <strong className="font-medium">{recorded.authorityReference}</strong>. The one
          below is what you wrote before, and it replaces that. To keep both, write both.
        </p>
      )}
      <TextField
        label="Report Number"
        name="reference"
        required
        maxLength={100}
        // At least one character that isn't a space.
        pattern=".*\S.*"
        title="The number they gave you"
        autoComplete="off"
        spellCheck={false}
        defaultValue={typed?.reference ?? recorded.authorityReference ?? ""}
        hint="From the CyberTipline, Cybertip.ca or the police. If there is more than one, write them all here: this replaces what was recorded before."
      />
      <TextField
        label="Reported On"
        name="submittedAt"
        type="datetime-local"
        required
        min="2020-01-02T00:00"
        max={now}
        defaultValue={typed?.submittedAt ?? now}
        hint="In your own time zone."
      />
    </ConfirmDialog>
  );
};

export const HoldActions = (props: HoldActionsProps) => {
  const { asking, place, ask, close, finish } = useChange<Asking>();
  // Kept for when the dialog is opened again, because a refusal asks to reload first.
  const [typed, setTyped] = useState<Typed>({});
  const open = (dialog: Asking["dialog"]) => ask({ dialog, shown: props, typed });
  const onRefused = (latest: Typed) => setTyped((before) => ({ ...before, ...latest }));
  const dialog = asking && { ...asking.shown, typed: asking.typed, onRefused, finish, onClose: close };

  return (
    <>
      <ChangeGroup label="Hold" place={place} className="flex flex-col gap-2">
        {props.change && (
          <Button isWide onClick={() => open("hold")}>
            {props.heldUntil ? "Change Hold" : "Set Hold"}
          </Button>
        )}
        {props.release && (
          <Button isWide onClick={() => open("release")}>
            Release Hold
          </Button>
        )}
        <Button isWide onClick={() => open("authority")}>
          {props.recorded.authorityReference ? "Change Authority Report" : "Record Authority Report"}
        </Button>
      </ChangeGroup>
      {dialog && asking.dialog === "hold" && <HoldDialog {...dialog} />}
      {dialog && asking.dialog === "release" && <ReleaseDialog {...dialog} />}
      {dialog && asking.dialog === "authority" && <AuthorityDialog {...dialog} />}
    </>
  );
};
