// The app's own Metro config, with stand-ins for what a browser doesn't have.
// Only `pnpm preview build` uses it, through EXPO_OVERRIDE_METRO_CONFIG.
const path = require("path");
const config = require("../../metro.config.js");

const STAND_INS = {
  "@/lib/auth0": "auth0.js",
  "@/lib/env": "env.js",
  "expo-blur": "blur.js",
  "expo-file-system": "file-system.js",
  "expo-secure-store": "secure-store.js",
  "expo-notifications": "notifications.js",
  "expo-image-picker": "image-picker.js",
  "expo-media-library": "empty.js",
  "react-native-share": "empty.js",
  "@react-native-community/datetimepicker": "date-picker.js",
};

const { resolveRequest } = config.resolver;
config.resolver.resolveRequest = (context, name, platform) => {
  // A stand-in may still use the real module.
  const fromApp = !/node_modules|stand-ins/.test(context.originModulePath);
  if (fromApp && STAND_INS[name]) {
    return { type: "sourceFile", filePath: path.join(__dirname, "stand-ins", STAND_INS[name]) };
  }
  return (resolveRequest ?? context.resolveRequest)(context, name, platform);
};
config.transformer.babelTransformerPath = require.resolve("./transformer.js");

module.exports = config;
