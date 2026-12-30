import { easeAt, sliceEase } from "./easing";
import type { Item, Keyframe, Micros } from "./project";

export function sample(keys: Keyframe[], t: Micros): number {
  if (!keys.length) return NaN;
  if (t <= keys[0].t) return keys[0].v;
  const last = keys[keys.length - 1];
  if (t >= last.t) return last.v;
  let i = 1;
  while (keys[i].t < t) i++;
  const a = keys[i - 1], b = keys[i];
  const x = (t - a.t) / (b.t - a.t || 1);
  // A held value changes at the next key, not a frame after it.
  if (a.ease === "hold") return x >= 1 ? b.v : a.v;
  return a.v + (b.v - a.v) * easeAt(a.ease, x);
}

/** The part of a curve between two times, moved to start at zero. It reads the same as the whole curve did there. */
export function sliceKeys(keys: Keyframe[], from: Micros, to: Micros): Keyframe[] {
  if (!keys.length) return [];
  const before = keys.filter(k => k.t < from), inside = keys.filter(k => k.t >= from && k.t <= to), after = keys.filter(k => k.t > to);
  const out = inside.map(k => ({ ...k, t: k.t - from }));
  const head = before.at(-1), tail = after[0];
  if (tail && inside.length) {
    const a = inside[inside.length - 1];
    if (a.t < to) {
      out[out.length - 1].ease = sliceEase(a.ease, 0, (to - a.t) / (tail.t - a.t));
      out.push({ t: to - from, v: sample(keys, to), ease: "linear" });
    }
  }
  if (inside[0]?.t !== from && (head || !inside.length)) {
    const b = inside[0] ?? tail;
    const at = (t: Micros) => (t - head!.t) / (b.t - head!.t);
    out.unshift({ t: 0, v: sample(keys, from), ease: head && b ? sliceEase(head.ease, at(from), Math.min(1, at(to))) : "linear" });
    if (head && tail && !inside.length) out.push({ t: to - from, v: sample(keys, to), ease: "linear" });
  }
  return out;
}

/** Read a numeric property, animated if it has keyframes. `path` is like "transform.scale". */
export function valueAt(item: Item, path: string, local: Micros): number {
  const keys = item.keyframes?.[path];
  if (keys?.length) return sample(keys, local);
  let v: unknown = item;
  for (const part of path.split(".")) v = (v as Record<string, unknown> | undefined)?.[part];
  return typeof v === "number" ? v : 0;
}

