import { z } from "zod";
import type { SettingDefinition } from "./types.js";

/** The shape `valuesSchema` builds: each key's schema, optional. */
export type ValuesShape<D extends SettingDefinition> = {
  [X in D as X["key"]]: z.ZodOptional<X["schema"]>;
};

/**
 * A patch of values for `definitions`: strict, so a key outside them is
 * rejected, and every member optional, so a patch names only the keys it
 * writes. A key accepts `null` only when its own schema is nullable; clearing
 * a scope's override row uses the separate `reset` field on the patch body.
 */
export function valuesSchema<const D extends readonly SettingDefinition[]>(
  definitions: D
) {
  return z.strictObject(
    Object.fromEntries(
      definitions.map((definition) => [
        definition.key,
        definition.schema.optional(),
      ])
    ) as ValuesShape<D[number]>
  );
}
