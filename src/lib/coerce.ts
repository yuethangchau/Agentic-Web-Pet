/** Coercions for untrusted input: LLM JSON and records written by older versions. */

export const asArray = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);

export const asString = (value: unknown): string => (typeof value === 'string' ? value : '');

export function asNumber(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

/** Pick `value` only if it is one of `allowed`, else the first entry. */
export function asEnum<T extends string>(allowed: readonly T[], value: unknown): T {
  return allowed.find((option) => option === value) ?? allowed[0];
}
