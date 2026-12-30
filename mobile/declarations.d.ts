declare module "*.svg" {
  import React from "react";
  import { SvgProps } from "react-native-svg";
  const content: React.FC<SvgProps>;
  export default content;
}

declare module "*.png" {
  const source: number;
  export default source;
}

declare module "*.jpg" {
  const source: number;
  export default source;
}

// For app.config.ts, which Node runs. The app itself has no files to look for this way.
declare module "fs" {
  export const existsSync: (path: string) => boolean;
}

// TypeScript 6 enables noUncheckedSideEffectImports by default.
declare module "*.css" {}
