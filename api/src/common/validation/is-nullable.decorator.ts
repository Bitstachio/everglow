import { ValidateIf } from "class-validator";

/**
 * Lets null through and still asks for the field: unlike IsOptional, leaving
 * it out fails its other checks.
 */
export const IsNullable = (): PropertyDecorator => ValidateIf((_object, value) => value !== null);
