import { AppIcon } from "@/components/ui/app-icon";
import { useSheetRoom } from "@/components/ui/bottom-sheet/use-sheet-room";
import { Display } from "@/components/ui/display";
import { EdgePrint } from "@/components/ui/edge-print";
import { IconButton } from "@/components/ui/icon-button";
import { MaxTextScale } from "@/constants/text-scale";
import i18n from "@/i18n/instance";
import { formatDate, formatMonth } from "@/lib/format-date";
import { colorTokens } from "@/theme/tokens";
import { CaretLeft, CaretRight, type Icon } from "phosphor-react-native";
import { memo, useCallback, useEffect, useState, type ReactNode } from "react";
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
  /** While the day is being saved, neither it nor the month changes. */
  locked?: boolean;
};

const DAY_CLASSES: Record<CalendarDayState, { cell: string; text: string }> = {
  open: { cell: "", text: "text-text" },
  selected: { cell: "rounded-paper bg-leader", text: "text-on-leader" },
  window: { cell: "bg-sprocket", text: "text-text" },
  unavailable: { cell: "", text: "text-outline-soft" },
};

// Every month takes six rows, so the slip keeps its height as the months turn.
const CELLS = 6 * 7;
/** What the notes can take when the sixth week is empty, in points: the week, and part of the gap under it. */
const EMPTY_WEEK = 44 + 6;

const StepButton = ({ icon, label, onPress }: { icon: Icon; label: string; onPress?: () => void }) => (
  <IconButton accessibilityLabel={label} disabled={!onPress} onPress={onPress}>
    <AppIcon icon={icon} size="sm" color={colorTokens.text} />
  </IconButton>
);

/** A finger's height. The lit box in it is a little lower, so the weeks stay apart. */
const CELL_HEIGHT = "min-h-[44px]";

const BlankCell = () => <View testID="date-picker-blank" className={`${CELL_HEIGHT} w-1/7`} />;

type DayCellProps = { time: number; state: CalendarDayState; locked: boolean; onPick: (time: number) => void };

/** One day. Memoized on plain values, so a tap redraws only the days whose look changes. */
const DayCell = memo(({ time, state, locked, onPick }: DayCellProps) => {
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
      className={`${CELL_HEIGHT} w-1/7 justify-center active:opacity-60`}
    >
      <View className={`min-h-11 items-center justify-center ${classes.cell}`.trim()}>
        {/* Two figures no longer fit a day on a 360 wide phone much above this. */}
        <Text maxFontSizeMultiplier={MaxTextScale.titleRow} className={`font-mono text-body ${classes.text}`}>
          {date.getDate()}
        </Text>
      </View>
    </Pressable>
  );
});
DayCell.displayName = "DayCell";

type MonthGridProps = CalendarOptions & {
  month: Date;
  width: number;
  locked: boolean;
  onPick: (time: number) => void;
};

// Each month spans the sheet edge to edge with the sheet's own margins inside,
// so its days line up under the weekdays and months part with a gap as they pass.
const MonthGrid = ({ month, width, locked, onPick, ...options }: MonthGridProps) => {
  const days = calendarMonth(month, options);
  return (
    <View style={{ width }} className="flex-row flex-wrap px-4">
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
 * The app's calendar: a month of days, with the chosen day lit. The sheet
 * around it keeps the day, and has the button that sets it if there is one.
 * `DatePickerSheet` puts it in its own sheet; inside another sheet, show it as
 * a nested step.
 */
export const DatePickerCard = ({
  edge,
  day,
  earliest,
  latest,
  window,
  note,
  onPick,
  once,
  locked = false,
}: DatePickerCardProps) => {
  const { t } = useTranslation("create");
  const hasNote = Boolean(note);
  const { firstDay, pick, month, months, onPrevious, onNext, pageWidth, strip } = useDatePickerCard({
    day,
    earliest,
    latest,
    onPick,
    once,
  });

  // The days must not move between two taps, so with notes under them the sheet keeps its height from the
  // first one. Notes that need more room, for one day or on a small screen, first take an empty sixth week.
  const { overflow, keepHeight } = useSheetRoom();
  const pickInPlace = useCallback(
    (time: number) => {
      if (hasNote) keepHeight();
      pick(time);
    },
    [hasNote, keepHeight, pick],
  );
  const isTooTall = hasNote && overflow > 1;
  useEffect(() => {
    if (isTooTall) keepHeight();
  }, [isTooTall, keepHeight]);
  const longestMonth = months
    .map(({ month: shown }) => formatMonth(shown))
    .reduce((longest, name) => (name.length > longest.length ? name : longest));

  const [isClosed, setIsClosed] = useState(false);
  const hasEmptyWeek = calendarMonth(month, { selected: day, earliest: firstDay, latest }).length <= CELLS - 7;
  const closes = hasEmptyWeek && (isClosed ? overflow > 1 - EMPTY_WEEK : isTooTall);
  if (closes !== isClosed) setIsClosed(closes);

  return (
    <View>
      {edge ? <EdgePrint className="mb-2">{edge}</EdgePrint> : null}
      <View className="mb-3 mt-0.5 flex-row items-center justify-between gap-3">
        {/* It gives way to the arrows, which always stay on the screen. */}
        <View className="min-w-0 flex-1">
          {/* Room for the longest name: with large text only some take two lines, and the days would move. */}
          <Display
            variant="slip"
            maxFontSizeMultiplier={MaxTextScale.bar}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            className="opacity-0"
          >
            {longestMonth}
          </Display>
          <View className="absolute inset-0 justify-center">
            <Display variant="slip" maxFontSizeMultiplier={MaxTextScale.bar}>
              {formatMonth(month)}
            </Display>
          </View>
        </View>
        <View className="flex-row gap-3">
          <StepButton icon={CaretLeft} label={t("when.previousMonth")} onPress={locked ? undefined : onPrevious} />
          <StepButton icon={CaretRight} label={t("when.nextMonth")} onPress={locked ? undefined : onNext} />
        </View>
      </View>

      <View className="flex-row">
        {WEEKDAY_INITIALS.map((weekday, i) => (
          <View key={`weekday-${i}`} className="min-h-5.5 w-1/7 items-center justify-center">
            <EdgePrint size="frame-label" maxFontSizeMultiplier={MaxTextScale.bar}>
              {weekday}
            </EdgePrint>
          </View>
        ))}
      </View>
      <ScrollView
        testID="date-picker-months"
        horizontal
        pagingEnabled
        scrollEnabled={!locked}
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
              locked={locked}
              selected={day}
              window={window}
              earliest={firstDay}
              latest={latest}
              onPick={pickInPlace}
            />
          ) : (
            <View key={index} style={{ width: pageWidth }} />
          ),
        )}
      </ScrollView>

      {note ? (
        // Over an empty week, the gap reaches the week above it: clear, and open to taps, so a chosen day there keeps
        // its lower corners. The notes hide the sixth week of a month that is swiped in.
        <View
          testID="date-picker-note"
          pointerEvents="box-none"
          className="pt-1.5"
          style={{ marginTop: closes ? -EMPTY_WEEK : 0 }}
        >
          <View className="bg-sheet pt-2">{note}</View>
        </View>
      ) : null}
    </View>
  );
};
