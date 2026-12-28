import { Button } from "@/components/ui/button";
import { Display } from "@/components/ui/display";
import { FilmGrain } from "@/components/ui/film-grain";
import { ScreenState } from "@/components/ui/screen-state";
import { CloseButton, TopBar } from "@/components/ui/top-bar";
import { ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { eventLoadFailed } from "../lib/event-load-failed";
import { useEndEarlyScreen } from "../hooks/use-end-early-screen";

/** End early: what stops and until when the photos stay, before an organizer ends the event for everyone. */
const EndEarlyScreen = () => {
  const screen = useEndEarlyScreen();
  // A native full-screen modal gives the native SafeAreaView no insets, so pad from the provider's.
  const insets = useSafeAreaInsets();

  if (screen.loadFailure || screen.isLoading) {
    return (
      <View className="flex-1 bg-ground" style={{ paddingTop: insets.top, paddingBottom: insets.bottom }}>
        {screen.loadFailure ? (
          <ScreenState
            {...eventLoadFailed({
              failure: screen.loadFailure,
              title: screen.loadFailedTitle,
              onRetry: screen.onRetryLoad,
              retrying: screen.retryingLoad,
              onBack: screen.onClose,
            })}
            closes
          />
        ) : (
          <ScreenState state="loading" closes onBack={screen.onClose} />
        )}
      </View>
    );
  }

  return (
    <View className="flex-1 bg-ground" style={{ paddingTop: insets.top, paddingBottom: insets.bottom }}>
      <TopBar
        title={screen.edge}
        left={
          <CloseButton accessibilityLabel={screen.closeLabel} onPress={screen.onClose} disabled={screen.isCutting} />
        }
      />
      <ScrollView className="flex-1" contentContainerClassName="pb-6 pt-4">
        <View className="gap-6 px-5">
          <Display>{screen.title}</Display>
          <View className="gap-4">
            <Text className="font-sans text-body text-text-2">{screen.body}</Text>
            <Text className="font-sans text-body text-text-2">{screen.footnote}</Text>
          </View>
        </View>
      </ScrollView>

      <View className="gap-2.5 px-5 pb-footer pt-3">
        {screen.error ? (
          <Text accessibilityRole="alert" className="font-sans text-body text-pencil">
            {screen.error}
          </Text>
        ) : null}
        <Button
          testID="end-early-confirm"
          title={screen.confirmLabel}
          variant="danger"
          onPress={screen.onConfirm}
          isLoading={screen.isCutting}
        />
        <Button title={screen.cancelLabel} variant="secondary" onPress={screen.onClose} disabled={screen.isCutting} />
      </View>
      <FilmGrain />
    </View>
  );
};

export default EndEarlyScreen;
