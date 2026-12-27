import splashWordmark from "@/assets/images/splash-wordmark.png";
import { useReduceMotion } from "@/hooks/use-reduce-motion";
import { usePathname } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { Animated, Image, View } from "react-native";

// The native splash's own picture and size (the expo-splash-screen plugin in
// app.json: imageWidth 220), centred the same way, so the hand-off from the
// native splash to this screen changes no pixel. The PNG is square, as the
// plugin pads it, so it lands on whole pixels like the native one. Points,
// not spacing classes, so the size is exactly the native one.
const SPLASH_SIZE = 220;

const hideNativeSplash = () => void SplashScreen.hideAsync();

type LaunchScreenProps = {
  /** The image is on screen, or never will be, and the native splash has been told to go. */
  onDrawn?: () => void;
};

/**
 * 01.1 Launch: the name alone on black while the session is checked. It draws
 * the native splash's image rather than live text, because rendered text and
 * the image never match exactly. No grain here: the native splash can't carry
 * it. The native splash is hidden once the image has drawn (see
 * app/_layout.tsx), never before, so there's no blank frame in between.
 */
export const LaunchScreen = ({ onDrawn }: LaunchScreenProps) => {
  const { t } = useTranslation("start");
  const handOver = () => {
    hideNativeSplash();
    onDrawn?.();
  };
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={t("launch.status")}
      accessibilityState={{ busy: true }}
      className="flex-1 items-center justify-center bg-ground"
    >
      <Image
        testID="launch-wordmark"
        source={splashWordmark}
        style={{ width: SPLASH_SIZE, height: SPLASH_SIZE }}
        onLoad={handOver}
        // Never leave the native splash up, even if the image can't draw.
        onError={handOver}
      />
    </View>
  );
};

const CURTAIN_FADE_MS = 250;
/** If the start route never redirects, or the image never draws, the curtain lifts anyway. */
export const LAUNCH_LIMIT_MS = 1500;

let holds = 0;
const watchers = new Set<() => void>();
const setHolds = (count: number) => {
  holds = count;
  watchers.forEach((tell) => tell());
};
const watchHolds = (tell: () => void) => {
  watchers.add(tell);
  return () => void watchers.delete(tell);
};

/**
 * Keeps the launch screen up while the first screen doesn't know yet what to
 * show, but no longer than LAUNCH_LIMIT_MS. Once the app is open it does nothing.
 */
export const useHoldLaunch = (waiting: boolean) => {
  // Before the first paint, so the curtain doesn't start to fade.
  useLayoutEffect(() => {
    if (!waiting) return;
    setHolds(holds + 1);
    return () => setHolds(holds - 1);
  }, [waiting]);
};

let curtainUp = false;

/** Whether the launch screen still covers the app, or is fading out over it. */
export const isLaunchScreenUp = () => curtainUp;

type LaunchCurtainProps = {
  /** The session is known, so the start route can redirect. */
  ready: boolean;
};

/**
 * The launch screen over the app, from the first paint until the start route
 * has redirected to the first real screen, then faded out. One element
 * throughout, so its image is drawn once and never blinks. It waits for that
 * image even when the session is known sooner: fading behind the native splash
 * would end in a cut. The first screen can hold it a little longer (useHoldLaunch).
 */
export const LaunchCurtain = ({ ready }: LaunchCurtainProps) => {
  const pathname = usePathname();
  const reduceMotion = useReduceMotion();
  const [opacity] = useState(() => new Animated.Value(1));
  const [drawn, setDrawn] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  const [lifted, setLifted] = useState(false);
  const held = useSyncExternalStore(watchHolds, () => holds > 0);
  const arrived = ready && ((drawn && pathname !== "/" && !held) || timedOut);

  useEffect(() => {
    if (!ready) return;
    const timer = setTimeout(() => setTimedOut(true), LAUNCH_LIMIT_MS);
    return () => clearTimeout(timer);
  }, [ready]);

  useEffect(() => {
    if (!arrived) return;
    hideNativeSplash();
    const fade = Animated.timing(opacity, {
      toValue: 0,
      duration: reduceMotion ? 0 : CURTAIN_FADE_MS,
      useNativeDriver: true,
    });
    fade.start(({ finished }) => finished && setLifted(true));
    return () => fade.stop();
  }, [arrived, opacity, reduceMotion]);

  useLayoutEffect(() => {
    curtainUp = !lifted;
    return () => {
      curtainUp = false;
    };
  }, [lifted]);

  if (lifted) return null;
  return (
    <Animated.View pointerEvents={arrived ? "none" : "auto"} className="absolute inset-0" style={{ opacity }}>
      <LaunchScreen onDrawn={() => setDrawn(true)} />
    </Animated.View>
  );
};
