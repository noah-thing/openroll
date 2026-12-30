import type { Project } from "./project";

/** Deep equality for plain JSON data. A key set to undefined counts as missing, as it does once saved. */
export function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b || Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const other = b as unknown[];
    return a.length === other.length && a.every((v, i) => same(v, other[i]));
  }
  const x = a as Record<string, unknown>, y = b as Record<string, unknown>;
  for (const k in x) if (!same(x[k], y[k])) return false;
  for (const k in y) if (y[k] !== undefined && x[k] === undefined) return false;
  return true;
}

/** Whether two states of a project differ in nothing but the time they were changed. */
export function sameProject(a: Project, b: Project): boolean {
  return a === b || same({ ...a, modified: 0 }, { ...b, modified: 0 });
}
