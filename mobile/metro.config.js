const { getDefaultConfig } = require("expo/metro-config");
const { withNativewind } = require("nativewind/metro");

const config = getDefaultConfig(__dirname);

const { transformer, resolver } = config;

// Zod exports its error messages in some sixty languages, and Metro can't leave them out by itself.
// The app writes its own messages, so the whole set stays out of the bundle. English, zod's default, is loaded apart.
const isZodLanguages = (origin, name) => name === "../locales/index.js" && /\/zod\/v4\/(classic|core)\//.test(origin);

config.transformer = {
  ...transformer,
  babelTransformerPath: require.resolve("react-native-svg-transformer/expo"),
};
config.resolver = {
  ...resolver,
  assetExts: resolver.assetExts.filter((ext) => ext !== "svg"),
  sourceExts: [...resolver.sourceExts, "svg"],
  resolveRequest: (context, name, platform) =>
    isZodLanguages(context.originModulePath, name)
      ? { type: "empty" }
      : (resolver.resolveRequest ?? context.resolveRequest)(context, name, platform),
};

module.exports = withNativewind(config);
