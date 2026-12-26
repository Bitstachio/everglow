import { AppIcon } from "@/components/ui/app-icon";
import { Button } from "@/components/ui/button";
import { Display } from "@/components/ui/display";
import { EdgePrint } from "@/components/ui/edge-print";
import { IconButton } from "@/components/ui/icon-button";
import i18n from "@/i18n/instance";
import { formatDate, formatMonth } from "@/lib/format-date";
import { colorTokens } from "@/theme/tokens";
import { CaretLeft, CaretRight, type Icon } from "phosphor-react-native";
import { memo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, ScrollView, Text, View } from "react-native";
import { calendarMonth, WEEKDAY_INITIALS, type CalendarDayState, type CalendarOptions } from "../../lib/new-event";
import { useDatePickerCard } from "./use-date-picker-card";

export type DatePickerCardProps = {
  /** Edge print above the month, unless the sheet has a title. */
  edge?: string;
  /** The day chosen when the calendar opens, and the month it opens on. */
  day: Date;
  /** The first day that can be picked; today when left out. */
  earliest?: Date;
  /** The last day that can be picked. */
  latest: Date;
  /** The days to shade once `day` is picked, such as how long the gallery stays open. */
  windowFor: (day: Date) => CalendarOptions["window"];
  /** Every tap on a day, before it is set. */
  onPick?: (day: Date) => void;
  /** Optional lines above the button for the day picked so far, such as who will see the new date. */
  noteFor?: (day: Date) => ReactNode;
  /** "Set Sat, 7 Nov" / "Move to Sat, 14 Nov". */
  setLabel: (day: string) => string;
  onSet: (day: Date) => void;
  /** Disable the button while a move is saving. */
  isSetting?: boolean;
};

const DAY_CLASSES: Record<CalendarDayState, { cell: string; text: string }> = {
  open: { cell: "", text: "text-text" },
  selected: { cell: "rounded-paper bg-leader", text: "text-on-leader" },
  window: { cell: "bg-sprocket", text: "text-text" },
  unavailable: { cell: "", text: "text-outline-soft" },
};

// Every month takes six rows, so the slip keeps its height as the months turn.
const CELLS = 6 * 7;

const StepButton = ({ icon, label, onPress }: { icon: Icon; label: string; onPress?: () => void }) => (
  <IconButton accessibilityLabel={label} disabled={!onPress} onPress={onPress}>
    <AppIcon icon={icon} size="sm" color={colorTokens.text} />
  </IconButton>
);

const BlankCell = () => <View testID="date-picker-blank" className="h-9.5 w-1/7" />;

type DayCellProps = { time: number; state: CalendarDayState; locked?: boolean; onPick: (time: number) => void };

/** One day. Memoized on plain values, so a tap redraws only the days whose look changes. */
const DayCell = memo(({ time, state, locked = false, onPick }: DayCellProps) => {
  const date = new Date(time);
  const name = formatDate(date);
  const unavailable = state === "unavailable";
  const disabled = unavailable || locked;
  const classes = DAY_CLASSES[state];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={unavailable ? i18n.t("when.unavailable", { ns: "create", day: name }) : name}
      accessibilityState={{ selected: state === "selected", disabled }}
      disabled={disabled}
      onPress={() => onPick(time)}
      className={`h-9.5 w-1/7 items-center justify-center ${classes.cell}`.trim()}
    >
      <Text className={`font-mono text-body ${classes.text}`}>{date.getDate()}</Text>
    </Pressable>
  );
});
DayCell.displayName = "DayCell";

type MonthGridProps = CalendarOptions & {
  month: Date;
  width: number;
  locked?: boolean;
  onPick: (time: number) => void;
};

// Each month spans the sheet edge to edge with the sheet's own margins inside,
// so its days line up under the weekdays and months part with a gap as they pass.
const MonthGrid = ({ month, width, locked = false, onPick, ...options }: MonthGridProps) => {
  const days = calendarMonth(month, options);
  return (
    <View style={{ width }} className="flex-row flex-wrap gap-y-1.5 px-5">
      {days.map(({ key, date, state }) =>
        date ? (
          <DayCell key={key} time={date.getTime()} state={state} locked={locked} onPick={onPick} />
        ) : (
          <BlankCell key={key} />
        ),
      )}
      {Array.from({ length: CELLS - days.length }, (_, i) => (
        <BlankCell key={`pad-${i}`} />
      ))}
    </View>
  );
};

/**
 * The app's calendar: a month of days, with the chosen day lit and the days
 * that go with it shaded. It keeps the tapped day and the month to itself and
 * hands the day over when it is set. `DatePickerSheet` puts it in its own
 * sheet; inside another sheet, show it as a nested step.
 */
export const DatePickerCard = ({
  edge,
  day,
  earliest,
  latest,
  windowFor,
  onPick,
  noteFor,
  setLabel,
  onSet,
  isSetting = false,
}: DatePickerCardProps) => {
  const { t } = useTranslation("create");
  const { firstDay, picked, pick, month, months, onPrevious, onNext, pageWidth, strip } = useDatePickerCard({
    day,
    earliest,
    latest,
    onPick,
  });
  const window = windowFor(picked);
  const note = noteFor?.(picked);

  return (
    <View>
      {edge ? <EdgePrint className="mb-2">{edge}</EdgePrint> : null}
      <View className="mb-3 mt-0.5 flex-row items-center justify-between">
        <Display variant="slip">{formatMonth(month)}</Display>
        <View className="flex-row gap-3">
          <StepButton icon={CaretLeft} label={t("when.previousMonth")} onPress={isSetting ? undefined : onPrevious} />
          <StepButton icon={CaretRight} label={t("when.nextMonth")} onPress={isSetting ? undefined : onNext} />
        </View>
      </View>

      <View className="flex-row">
        {WEEKDAY_INITIALS.map((weekday, i) => (
          <View key={`weekday-${i}`} className="h-5.5 w-1/7 items-center justify-center">
            <EdgePrint size="frame-label">{weekday}</EdgePrint>
          </View>
        ))}
      </View>
      <ScrollView
        testID="date-picker-months"
        horizontal
        pagingEnabled
        scrollEnabled={!isSetting}
        showsHorizontalScrollIndicator={false}
        scrollEventThrottle={16}
        className="-mx-5 mt-1.5"
        {...strip}
      >
        {months.map(({ index, month: shown, isDrawn }) =>
          isDrawn ? (
            <MonthGrid
              key={index}
              month={shown}
              width={pageWidth}
              locked={isSetting}
              selected={picked}
              window={window}
              earliest={firstDay}
              latest={latest}
              onPick={pick}
            />
          ) : (
            <View key={index} style={{ width: pageWidth }} />
          ),
        )}
      </ScrollView>

      {note ? <View className="mt-3.5">{note}</View> : null}

      <View className="mt-4">
        <Button
          testID="date-picker-set"
          title={setLabel(formatDate(picked))}
          onPress={() => onSet(picked)}
          isLoading={isSetting}
          disabled={isSetting}
        />
      </View>
    </View>
  );
};
