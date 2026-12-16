import type { DiffEntry, JsonValue, State } from "./types";

export const cloneState = (s: State): State => structuredClone(s);

/** Reads "orders.A1001.status" style paths. */
export function getPath(state: State, path: string): JsonValue | undefined {
  let cur: unknown = state;
  for (const key of path.split(".")) {
    if (cur === null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[key];
  }
  return cur as JsonValue | undefined;
}

function flatten(value: unknown, prefix: string, out: Map<string, JsonValue>) {
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    // Empty objects produce no leaves: a table going from {} to one row shows up as that row's fields.
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) flatten(v, prefix ? `${prefix}.${k}` : k, out);
  } else {
    out.set(prefix, value as JsonValue);
  }
}

/** Leaf-level diff between two states. Arrays are compared as whole values. */
export function diffStates(before: State, after: State): DiffEntry[] {
  const a = new Map<string, JsonValue>();
  const b = new Map<string, JsonValue>();
  flatten(before, "", a);
  flatten(after, "", b);
  const paths = new Set([...a.keys(), ...b.keys()]);
  const diff: DiffEntry[] = [];
  for (const path of [...paths].sort()) {
    const x = a.get(path);
    const y = b.get(path);
    if (JSON.stringify(x) !== JSON.stringify(y)) diff.push({ path, before: x, after: y });
  }
  return diff;
}

export const sameValue = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y);
