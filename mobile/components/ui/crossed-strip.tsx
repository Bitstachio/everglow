import { useState } from "react";
import { View, type LayoutChangeEvent } from "react-native";
import { FilmStrip } from "./film-strip";
import { GreasePencil } from "./grease-pencil";

const BLANKS = [1, 2, 3, 4].map((number) => ({ key: String(number), number }));

/**
 * A strip of blank frames crossed out in grease pencil: nothing came through.
 * The picture for a load that failed or a connection that isn't there; the
 * words beside it say which, so it is hidden from assistive tech.
 */
export const CrossedStrip = () => {
  const [strip, setStrip] = useState({ width: 0, height: 0 });
  const onLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setStrip({ width: Math.round(width), height: Math.round(height) });
  };

  return (
    <View testID="crossed-strip" onLayout={onLayout}>
      <FilmStrip frames={BLANKS} />
      {strip.width > 0 ? (
        <View className="absolute inset-0 items-center justify-center">
          <GreasePencil mark="cross" width={strip.width * 0.32} height={strip.height * 0.9} drawOn />
        </View>
      ) : null}
    </View>
  );
};
