import birthday01 from "@/assets/images/welcome/birthday-01.jpg";
import birthday03 from "@/assets/images/welcome/birthday-03.jpg";
import birthday05 from "@/assets/images/welcome/birthday-05.jpg";
import nightout01 from "@/assets/images/welcome/nightout-01.jpg";
import nightout03 from "@/assets/images/welcome/nightout-03.jpg";
import trip02 from "@/assets/images/welcome/trip-02.jpg";
import trip03 from "@/assets/images/welcome/trip-03.jpg";
import wedding04 from "@/assets/images/welcome/wedding-04.jpg";
import wedding06 from "@/assets/images/welcome/wedding-06.jpg";
import wedding09 from "@/assets/images/welcome/wedding-09.jpg";
import wedding11 from "@/assets/images/welcome/wedding-11.jpg";
import { Photo } from "@/components/ui/photo";
import { LinearGradient } from "expo-linear-gradient";
import { styled } from "nativewind";
import { View } from "react-native";

// The middle column holds one photo fewer, so its photos are taller and the rows don't line up.
const COLUMNS = [
  {
    key: "left",
    photos: [
      { key: "wedding09", image: wedding09 },
      { key: "trip02", image: trip02 },
      { key: "birthday01", image: birthday01 },
      { key: "nightout03", image: nightout03 },
    ],
  },
  {
    key: "middle",
    photos: [
      { key: "birthday03", image: birthday03 },
      { key: "wedding06", image: wedding06 },
      { key: "wedding11", image: wedding11 },
    ],
  },
  {
    key: "right",
    photos: [
      { key: "birthday05", image: birthday05 },
      { key: "trip03", image: trip03 },
      { key: "wedding04", image: wedding04 },
      { key: "nightout01", image: nightout01 },
    ],
  },
] as const;

// The ground colour, fading in so the photos run into the headline below them.
const FADE = ["#0E0E0E00", "#0E0E0E"] as const;

const Gradient = styled(LinearGradient, { className: "style" });

/**
 * Sample photos laid out like an event's album, filling the space they're
 * given. Decorative: they take no touches and are hidden from assistive tech.
 */
export const WelcomePhotos = () => (
  <View
    testID="welcome-photos"
    pointerEvents="none"
    accessibilityElementsHidden
    importantForAccessibility="no-hide-descendants"
    className="flex-1 flex-row gap-0.5 overflow-hidden"
  >
    {COLUMNS.map(({ key, photos }) => (
      <View key={key} className="flex-1 gap-0.5">
        {photos.map((photo) => (
          <Photo key={photo.key} source={photo.image} contentFit="cover" className="w-full flex-1 rounded-frame" />
        ))}
      </View>
    ))}
    <Gradient colors={FADE} className="absolute inset-x-0 bottom-0 h-2/5" />
  </View>
);
