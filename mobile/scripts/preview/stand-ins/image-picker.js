// The phone's photo picker is not drawn. `pnpm preview smoke` shows a plain one; anywhere else, picking does nothing.
module.exports = {
  ...require("expo-image-picker"),
  requestMediaLibraryPermissionsAsync: async () => ({ status: "granted", granted: true, canAskAgain: true }),
  launchImageLibraryAsync: async () => (await globalThis.__preview?.pickPhoto?.()) ?? { canceled: true, assets: null },
};
