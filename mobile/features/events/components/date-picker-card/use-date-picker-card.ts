import { useReduceMotion } from "@/hooks/use-reduce-motion";
import { useCallback, useDeferredValue, useRef, useState } from "react";
import {
  useWindowDimensions,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollView,
} from "react-native";
import { addMonths, monthsBetween, startOfMonth } from "../../lib/new-event";

type UseDatePickerCardParams = {
  /** The day chosen when the calendar opens. */
  day: Date;
  /** Today when left out. */
  earliest?: Date;
  latest: Date;
  /** The day is chosen by the first tap; later taps do nothing. */
  onTap?: (day: Date) => void;
};

/**
 * The calendar's own state: the day tapped so far, the month on show, and which
 * months are drawn. It lives here so a tap redraws the calendar and not the
 * screen that opened it.
 */
export const useDatePickerCard = ({ day, earliest, latest, onTap }: UseDatePickerCardParams) => {
  const reduceMotion = useReduceMotion();
  const [today] = useState(() => new Date());
  const [pickedTime, setPickedTime] = useState(() => day.getTime());

  const firstDay = earliest ?? today;
  const firstMonth = startOfMonth(firstDay);
  const lastIndex = Math.max(0, monthsBetween(firstMonth, latest));
  const opensOn = Math.max(0, monthsBetween(firstMonth, day));
  const [monthIndex, setMonthIndex] = useState(Math.min(opensOn, lastIndex));

  // The month on show is drawn first and its neighbours right after, so the
  // calendar opens quickly and a swipe finds the next month ready. A drawn month stays drawn.
  const [wanted, setWanted] = useState({ from: monthIndex - 1, to: monthIndex + 1 });
  const drawn = useDeferredValue(wanted, { from: monthIndex, to: monthIndex });
  const drawAround = (index: number) =>
    setWanted((range) =>
      range.from <= index - 1 && range.to >= index + 1
        ? range
        : { from: Math.min(range.from, index - 1), to: Math.max(range.to, index + 1) },
    );

  // The months sit side by side in a paged strip, so a part swipe shows the next one coming in.
  const stripRef = useRef<ScrollView>(null);
  // The strip spans the sheet, which spans the screen; layout confirms it.
  const [pageWidth, setPageWidth] = useState(useWindowDimensions().width);
  // Where the strip opens. It must not follow the month: a new offset moves the strip under the finger.
  const [openingOffset] = useState(() => ({ x: monthIndex * pageWidth, y: 0 }));
  // Only a drag turns the month here; the strip being put in place, or moved by an arrow, doesn't.
  const dragging = useRef(false);

  const turnTo = (index: number) => {
    dragging.current = false;
    setMonthIndex(index);
    drawAround(index);
    stripRef.current?.scrollTo({ x: index * pageWidth, animated: !reduceMotion });
  };

  // Stable, so the days that look the same can skip the render a tap causes.
  const isSet = useRef(false);
  const pick = useCallback(
    (time: number) => {
      if (isSet.current) return;
      setPickedTime(time);
      if (!onTap) return;
      isSet.current = true;
      onTap(new Date(time));
    },
    [onTap],
  );

  return {
    firstDay,
    picked: new Date(pickedTime),
    pick,
    month: addMonths(firstMonth, monthIndex),
    months: Array.from({ length: lastIndex + 1 }, (_, index) => ({
      index,
      month: addMonths(firstMonth, index),
      isDrawn: index === monthIndex || (index >= drawn.from && index <= drawn.to),
    })),
    onPrevious: monthIndex > 0 ? () => turnTo(monthIndex - 1) : undefined,
    onNext: monthIndex < lastIndex ? () => turnTo(monthIndex + 1) : undefined,
    pageWidth,
    strip: {
      ref: stripRef,
      contentOffset: openingOffset,
      onScrollBeginDrag: () => {
        dragging.current = true;
      },
      onLayout: (event: LayoutChangeEvent) => {
        dragging.current = false;
        setPageWidth(event.nativeEvent.layout.width);
      },
      // Once the months have their width, keep the one on show in place.
      onContentSizeChange: (width: number) =>
        stripRef.current?.scrollTo({ x: (monthIndex * width) / (lastIndex + 1), animated: false }),
      onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => {
        if (!pageWidth) return;
        const index = Math.round(event.nativeEvent.contentOffset.x / pageWidth);
        if (index < 0 || index > lastIndex) return;
        // A screen reader moves the strip without a drag, so draw wherever it is.
        drawAround(index);
        if (dragging.current) setMonthIndex(index);
      },
    },
  };
};
