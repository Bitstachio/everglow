import { readFileSync } from "node:fs";
import { blurredCacheKey } from "../features/events/lib/photo-preview";

// `blurredCacheKey` names files that expo-image writes. If an update changes this, look at the names on an iPhone again.
test("expo-image still halves a blur on an iPhone, which is in the name of the blurred picture", () => {
  const module = readFileSync(require.resolve("expo-image/ios/ImageModule.swift"), "utf8");
  expect(module).toContain("view.blurRadius = radius / 2.0");
  expect(blurredCacheKey("photo:1:display", 40)).toBe("photo:1:display-SDImageBlurTransformer(20.000000)");
});
