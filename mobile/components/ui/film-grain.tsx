import grain from "@/assets/images/film-grain.png";
import { Image, View } from "react-native";

/**
 * Film grain over a screen's ground: a tiled noise texture that only lightens.
 * Place it last inside a full-screen container, but before any event cards: they
 * stay clear, on Home and where the event limit is reached. It takes no touches and is
 * hidden from assistive tech.
 *
 * The texture is white, with the noise and its 14% strength in the alpha
 * channel, which looks the same as screening grey noise. Don't give it a blend
 * mode or an opacity: the phone would have to composite the whole screen again
 * for every frame that scrolls under it.
 */
export const FilmGrain = () => (
  <View
    testID="film-grain"
    pointerEvents="none"
    accessibilityElementsHidden
    importantForAccessibility="no-hide-descendants"
    className="absolute inset-0"
  >
    <Image source={grain} resizeMode="repeat" className="h-full w-full" />
  </View>
);
