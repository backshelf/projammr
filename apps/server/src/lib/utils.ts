export type RecursivelyReplaceNullWithUndefined<T> = T extends null
  ? undefined
  : T extends (infer U)[]
    ? RecursivelyReplaceNullWithUndefined<U>[]
    : T extends Record<string, unknown>
      ? { [K in keyof T]: RecursivelyReplaceNullWithUndefined<T[K]> }
      : T;

export function nullsToUndefined<T>(
  obj: T
): RecursivelyReplaceNullWithUndefined<T> {
  if (obj === null || obj === undefined) {
    return undefined as RecursivelyReplaceNullWithUndefined<T>;
  }

  if (Array.isArray(obj)) {
    return obj.map((item) =>
      nullsToUndefined(item)
    ) as RecursivelyReplaceNullWithUndefined<T>;
  }

  if (typeof obj === "object") {
    const proto = Object.getPrototypeOf(obj);
    if (proto === Object.prototype || proto === null) {
      const out: Record<string, unknown> =
        proto === null ? Object.create(null) : {};
      for (const [key, value] of Object.entries(
        obj as Record<string, unknown>
      )) {
        out[key] = nullsToUndefined(value);
      }
      return out as RecursivelyReplaceNullWithUndefined<T>;
    }
  }

  return obj as RecursivelyReplaceNullWithUndefined<T>;
}
