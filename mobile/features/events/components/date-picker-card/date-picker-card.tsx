import { AppIcon } from "@/components/ui/app-icon";
import { useSheetOverflow } from "@/components/ui/bottom-sheet/use-sheet-overflow";
import { Display } from "@/components/ui/display";
import { EdgePrint } from "@/components/ui/edge-print";
import { IconButton } from "@/components/ui/icon-button";
import i18n from "@/i18n/instance";
import { formatDate, formatMonth } from "@/lib/format-date";
import { colorTokens } from "@/theme/tokens";
import { CaretLeft, CaretRight, type Icon } from "phosphor-react-native";
import { memo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Pressable, ScrollView, Text, View } from "react-native";
import { calendarMonth, WEEKDAY_INITIALS, type CalendarDayState, type CalendarOptions } from "../../lib/new-event";
import { useDatePickerCard } from "./use-date-picker-card";

export type DatePickerCardProps = {
  /** Edge print above the month, unless the sheet has a title. */
  edge?: string;
  /** The chosen day. The calendar opens on its month. */
  day: Date;
  /** The first day that can be picked; today when left out. */
  earliest?: Date;
  /** The last day that can be picked. */
  latest: Date;
  /** The days to shade, when `day` is one end of a range. */
  window?: CalendarOptions["window"];
  /** Optional lines under the days, such as who will see the new date. */
  note?: ReactNode;
  onPick: (day: Date) => void;
  /** The first tap chooses the day; later taps do nothing. */
  once?: boolean;
};

const DAY_CLASSES: Record<CalendarDayState, { cell: string; text: string }> = {
  open: { cell: "", text: "text-text" },
  selected: { cell: "rounded-paper bg-leader", text: "text-on-leader" },
  window: { cell: "bg-sprocket", text: "text-text" },
  unavailable: { cell: "", text: "text-outline-soft" },
};

// Every month takes six rows, so the slip keeps its height as the months turn.
const CELLS = 6 * 7;
/** The least a week takes, in points. */
const WEEK_HEIGHT = 44;

const StepButton = ({ icon, label, onPress }: { icon: Icon; label: string; onPress?: () => void }) => (
  <IconButton accessibilityLabel={label} disabled={!onPress} onPress={onPress}>
    <AppIcon icon={icon} size="sm" color={colorTokens.text} />
  </IconButton>
);

/** A finger's height. The lit box in it is a little lower, so the weeks stay apart. */
const CELL_HEIGHT = "min-h-[44px]";

const BlankCell = () => <View testID="date-picker-blank" className={`${CELL_HEIGHT} w-1/7`} />;

type DayCellProps = { time: number; state: CalendarDayState; onPick: (time: number) => void };

/** One day. Memoized on plain values, so a tap redraws only the days whose look changes. */
const DayCell = memo(({ time, state, onPick }: DayCellProps) => {
  const date = new Date(time);
  const name = formatDate(date);
  const disabled = state === "unavailable";
  const classes = DAY_CLASSES[state];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={disabled ? i18n.t("when.unavailable", { ns: "create", day: name }) : name}
      accessibilityState={{ selected: state === "selected", disabled }}
      disabled={disabled}
      onPress={() => onPick(time)}
      className={`${CELL_HEIGHT} w-1/7 justify-center rounded-paper active:bg-sprocket`}
    >
      <View className={`min-h-11 items-center justify-center ${classes.cell}`.trim()}>
        <Text className={`font-mono text-body ${classes.text}`}>{date.getDate()}</Text>
      </View>
    </Pressable>
  );
});
DayCell.displayName = "DayCell";

type MonthGridProps = CalendarOptions & { month: Date; width: number; onPick: (time: number) => void };

// Each month spans the sheet edge to edge with the sheet's own margins inside,
// so its days line up under the weekdays and months part with a gap as they pass.
const MonthGrid = ({ month, width, onPick, ...options }: MonthGridProps) => {
  const days = calendarMonth(month, options);
  return (
    <View style={{ width }} className="flex-row flex-wrap px-4">
      {days.map(({ key, date, state }) =>
        date ? <DayCell key={key} time={date.getTime()} state={state} onPick={onPick} /> : <BlankCell key={key} />,
      )}
      {Array.from({ length: CELLS - days.length }, (_, i) => (
        <BlankCell key={`pad-${i}`} />
      ))}
    </View>
  );
};

/**
 * The app's calendar: a month of days, with the chosen day lit. The sheet
 * around it keeps the day, and has the button that sets it if there is one.
 * `DatePickerSheet` puts it in its own sheet; inside another sheet, show it as
 * a nested step.
 */
export const DatePickerCard = ({ edge, day, earliest, latest, window, note, onPick, once }: DatePickerCardProps) => {
  const { t } = useTranslation("create");
  const { firstDay, pick, month, months, onPrevious, onNext, pageWidth, strip } = useDatePickerCard({
    day,
    earliest,
    latest,
    onPick,
    once,
  });

  // On a small screen the notes move up over an empty sixth week. Only when the sheet is as tall as it
  // may be even then: it doesn't change its height as the months turn.
  const overflow = useSheetOverflow();
  const [isClosed, setIsClosed] = useState(false);
  const hasEmptyWeek = calendarMonth(month, { selected: day, earliest: firstDay, latest }).length <= CELLS - 7;
  const closes = hasEmptyWeek && overflow > (isClosed ? 0 : WEEK_HEIGHT);
  if (closes !== isClosed) setIsClosed(closes);

  return (
    <View>
      {edge ? <EdgePrint className="mb-2">{edge}</EdgePrint> : null}
      <View className="mb-3 mt-0.5 flex-row items-center justify-between">
        <Display variant="slip">{formatMonth(month)}</Display>
        <View className="flex-row gap-3">
          <StepButton icon={CaretLeft} label={t("when.previousMonth")} onPress={onPrevious} />
          <StepButton icon={CaretRight} label={t("when.nextMonth")} onPress={onNext} />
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
        showsHorizontalScrollIndicator={false}
        scrollEventThrottle={16}
        className="-mx-4 mt-1.5"
        {...strip}
      >
        {months.map(({ index, month: shown, isDrawn }) =>
          isDrawn ? (
            <MonthGrid
              key={index}
              month={shown}
              width={pageWidth}
              selected={day}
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

      {note ? (
        <View testID="date-picker-note" className="bg-sheet pt-3.5" style={{ marginTop: closes ? -WEEK_HEIGHT : 0 }}>
          {note}
        </View>
      ) : null}
    </View>
  );
};
