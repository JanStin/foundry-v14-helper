import type { Data } from "../../core/foundry.js";

export function getPath(data: Data, path: string): unknown {
  return path.split(".").reduce<unknown>((value, part) =>
    value !== null && typeof value === "object" ? (value as Data)[part] : undefined, data);
}

export function isMixed(documents: Data[], path: string): boolean {
  return documents.some(data => JSON.stringify(getPath(data, path)) !== JSON.stringify(getPath(documents[0] ?? {}, path)));
}

export function buildWallUpdates(ids: string[], values: Data, dirty: Set<string>): Data[] {
  const changes: Data = {};
  for (const key of dirty) {
    // Координаты и служебные поля никогда не распространяются на группу.
    if (key === "c" || key.startsWith("c.") || key.startsWith("_") || key.startsWith("flags.")) continue;
    if (Object.hasOwn(values, key)) changes[key] = values[key];
  }
  return Object.keys(changes).length ? ids.map(_id => ({ _id, ...changes })) : [];
}

export function segmentDistance(point: {x: number; y: number}, a: {x: number; y: number}, b: {x: number; y: number}): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(point.x - a.x - t * dx, point.y - a.y - t * dy);
}
