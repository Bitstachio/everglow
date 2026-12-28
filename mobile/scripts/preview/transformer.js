// React Native Web ignores experimental_backgroundImage. The CSS is the same under its web name.
const transformer = require("react-native-svg-transformer/expo");

module.exports.transform = ({ src, ...rest }) =>
  transformer.transform({ ...rest, src: src.replaceAll("experimental_backgroundImage", "backgroundImage") });
