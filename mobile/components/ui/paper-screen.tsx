import { NavigationBar } from "expo-navigation-bar";
import { useIsFocused } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { type ReactNode } from "react";
import { SafeAreaView } from "./safe-area-view";

/**
 * A full screen of the invite's paper. The phone's clock, battery, and Android
 * navigation bar turn dark with it, and white again as soon as another screen
 * is in front.
 */
export const PaperScreen = ({ children }: { children: ReactNode }) => {
  const isFocused = useIsFocused();
  return (
    <SafeAreaView className="flex-1 bg-paper">
      {isFocused ? (
        <>
          <StatusBar style="dark" animated />
          <NavigationBar style="dark" />
        </>
      ) : null}
      {children}
    </SafeAreaView>
  );
};
