import { Pressable, Text, View } from "react-native";

type UsernameSuggestionsProps = {
  suggestions: string[];
  onPick: (username: string) => void;
  /** "Use @maya.chen", for assistive tech. */
  pickLabel: (username: string) => string;
};

/** Free usernames to tap, all drawn alike: none of them is chosen until it's tapped. */
export const UsernameSuggestions = ({ suggestions, onPick, pickLabel }: UsernameSuggestionsProps) => (
  <View className="flex-row flex-wrap gap-2">
    {suggestions.map((username) => (
      <Pressable
        key={username}
        accessibilityRole="button"
        accessibilityLabel={pickLabel(username)}
        onPress={() => onPick(username)}
        hitSlop={{ top: 8, bottom: 8, left: 3, right: 3 }}
        className="min-h-8.5 max-w-full justify-center rounded-paper border border-outline-soft px-3 py-1.5 active:bg-pressed"
      >
        <Text className="font-mono text-text-button text-text">@{username}</Text>
      </Pressable>
    ))}
  </View>
);
