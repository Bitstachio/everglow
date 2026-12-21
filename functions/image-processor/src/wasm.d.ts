// The package types its separate .wasm build; this is the same module with the WebAssembly inlined.
declare module "libheif-js/libheif-wasm/libheif-bundle.js" {
  import type { MainModule } from "libheif-js/libheif-wasm/libheif.js";

  const createLibheif: () => MainModule;
  export default createLibheif;
}

// Node has this global; its types don't (TypeScript keeps them with the browser's).
declare namespace WebAssembly {
  class Memory {
    readonly buffer: ArrayBuffer;
    grow: (this: Memory, pages: number) => number;
  }
}
