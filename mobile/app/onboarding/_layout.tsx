import { OnboardingDraftProvider } from "@/features/profile/onboarding-draft";
import { Stack } from "expo-router";

// Onboarding is complete by the photo step, so there is no swiping back to
// the name and username from there. gestureEnabled only covers the iOS swipe;
// the photo screen also blocks Android's system back itself.
const OnboardingLayout = () => (
  <OnboardingDraftProvider>
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="photo" options={{ gestureEnabled: false }} />
    </Stack>
  </OnboardingDraftProvider>
);

export default OnboardingLayout;
