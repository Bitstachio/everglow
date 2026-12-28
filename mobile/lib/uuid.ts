import { uuid } from "expo-modules-core";

/** A random UUID. The generator ships with Expo itself, so it needs no package of its own. */
export const randomUuid = (): string => uuid.v4();
